import { createHash, randomInt, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { withIdempotency } from "../../lib/db/idempotency";
import { prisma } from "../../lib/prisma";
import { withTx } from "../../lib/db/tx";

const txOptions = { maxWait: 30_000, timeout: 30_000 };
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL must be set for ACID integration tests.");
}
const pgUrl = new URL(databaseUrl);
for (const parameter of ["schema", "connection_limit", "pool_timeout"]) {
  pgUrl.searchParams.delete(parameter);
}
const pgPool = new Pool({ connectionString: pgUrl.toString(), max: 8 });

function barrier(parties: number): () => Promise<void> {
  let arrived = 0;
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });

  return async () => {
    arrived += 1;
    if (arrived >= parties) {
      release();
    }
    await ready;
  };
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function findSqlState(error: unknown): string | undefined {
  const pending: unknown[] = [error];
  const seen = new Set<object>();
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value !== "object" || value === null || seen.has(value)) {
      continue;
    }
    seen.add(value);
    const record = value as Record<string, unknown>;
    for (const field of ["code", "sqlState", "sqlstate"]) {
      const candidate = record[field];
      if (candidate === "40001" || candidate === "40P01") {
        return candidate;
      }
    }
    if (typeof record.message === "string") {
      const match = record.message.match(/\b(40001|40P01)\b/);
      if (match) {
        return match[1];
      }
    }
    for (const field of ["meta", "cause", "originalError", "driverAdapterError"]) {
      if (record[field] !== undefined) {
        pending.push(record[field]);
      }
    }
  }
  return undefined;
}

async function createAccounts(
  count: number,
  balance = "1000.00",
): Promise<Array<{ id: number }>> {
  await prisma.acidAccount.createMany({
    data: Array.from({ length: count }, () => ({ balance })),
  });
  return prisma.acidAccount.findMany({
    orderBy: { id: "asc" },
    select: { id: true },
  });
}

async function runDeadlockPair(
  runner: (fn: (tx: Prisma.TransactionClient) => Promise<void>) => Promise<void>,
): Promise<PromiseSettledResult<void>[]> {
  const accounts = await createAccounts(2);
  const [first, second] = accounts.map(({ id }) => id);
  const meet = barrier(2);
  const lockInOrder = (left: number, right: number) => async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT "id" FROM "AcidAccount" WHERE "id" = ${left} FOR UPDATE`;
    await meet();
    await tx.$queryRaw`SELECT "id" FROM "AcidAccount" WHERE "id" = ${right} FOR UPDATE`;
  };
  return Promise.allSettled([
    runner(lockInOrder(first, second)),
    runner(lockInOrder(second, first)),
  ]);
}

async function runWriteSkewPair(
  runner: (fn: (tx: Prisma.TransactionClient) => Promise<void>) => Promise<void>,
): Promise<PromiseSettledResult<void>[]> {
  const accounts = await createAccounts(2, "10.00");
  const meet = barrier(2);
  const completedFirstRead = [false, false];
  const turnOff = (accountId: number, index: number) => async (
    tx: Prisma.TransactionClient,
  ) => {
    const [{ positive }] = await tx.$queryRaw<Array<{ positive: bigint }>>`
      SELECT COUNT(*) AS positive FROM "AcidAccount" WHERE "balance" > 0
    `;
    if (positive > BigInt(1)) {
      if (!completedFirstRead[index]) {
        completedFirstRead[index] = true;
        await meet();
      }
      await tx.acidAccount.update({
        where: { id: accountId },
        data: { balance: "0.00" },
      });
    }
  };
  return Promise.allSettled([
    runner(turnOff(accounts[0].id, 0)),
    runner(turnOff(accounts[1].id, 1)),
  ]);
}

async function provokeSerializableWriteSkew(): Promise<PromiseSettledResult<void>[]> {
  const accounts = await createAccounts(2, "10.00");
  const meet = barrier(2);
  const turnOff = async (accountId: number) => {
    const client = await pgPool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
      const { rows } = await client.query<{ positive: number }>(
        'SELECT COUNT(*)::int AS positive FROM "AcidAccount" WHERE "balance" > 0',
      );
      if (rows[0].positive > 1) {
        await meet();
        await client.query(
          'UPDATE "AcidAccount" SET "balance" = 0 WHERE "id" = $1',
          [accountId],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  };
  return Promise.allSettled(accounts.map(({ id }) => turnOff(id)));
}

async function transfer(
  requestId: string,
  fromId: number,
  toId: number,
  cents: number,
  injectFailure: boolean,
): Promise<void> {
  const amount = `${(cents / 100).toFixed(2)}`;
  const hash = createHash("sha256")
    .update(`${requestId}:${fromId}:${toId}:${amount}`)
    .digest("hex");
  let shouldInject = injectFailure;

  const operation = async (tx: Prisma.TransactionClient) => {
    const [low, high] = [fromId, toId].sort((a, b) => a - b);
    await tx.$queryRaw`
      SELECT "id" FROM "AcidAccount"
      WHERE "id" IN (${low}, ${high})
      ORDER BY "id"
      FOR UPDATE
    `;

    const debit = await tx.acidAccount.updateMany({
      where: { id: fromId, balance: { gte: amount } },
      data: { balance: { decrement: amount }, version: { increment: 1 } },
    });
    if (debit.count !== 1) {
      throw new Error("Insufficient funds in ACID transfer fixture.");
    }

    if (shouldInject) {
      shouldInject = false;
      throw new Error("Injected transfer failure.");
    }

    await tx.acidAccount.update({
      where: { id: toId },
      data: { balance: { increment: amount }, version: { increment: 1 } },
    });
    const created = await tx.acidTransfer.create({
      data: { requestId, fromId, toId, amount },
    });
    await tx.acidLedger.createMany({
      data: [
        { transferId: created.id, accountId: fromId, amount: `-${amount}` },
        { transferId: created.id, accountId: toId, amount },
      ],
    });
    return { status: 201, body: { requestId, transferId: created.id } };
  };

  try {
    await withIdempotency({ key: requestId, requestHash: hash }, operation);
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "Injected transfer failure.") {
      throw error;
    }
    await withIdempotency({ key: requestId, requestHash: hash }, operation);
  }
}

describe.sequential("PostgreSQL ACID foundation", () => {
  beforeEach(async () => {
    await prisma.idempotencyKey.deleteMany();
    await prisma.acidLedger.deleteMany();
    await prisma.acidTransfer.deleteMany();
    await prisma.acidCrashRecord.deleteMany();
    await prisma.acidAccount.deleteMany();
  });

  afterAll(async () => {
    await pgPool.end();
    await prisma.$disconnect();
  });

  it("rolls back a debit when the credit step throws", async () => {
    const [from, to] = await createAccounts(2);
    let callbackRuns = 0;
    await expect(
      withTx(async (tx) => {
        callbackRuns += 1;
        await tx.acidAccount.update({
          where: { id: from.id },
          data: { balance: { decrement: "10.00" } },
        });
        throw new Error("fail between debit and credit");
      }),
    ).rejects.toThrow("fail between debit and credit");
    expect(callbackRuns).toBe(1);

    const balances = await prisma.acidAccount.findMany({
      where: { id: { in: [from.id, to.id] } },
      orderBy: { id: "asc" },
      select: { balance: true },
    });
    expect(balances.map(({ balance }) => balance.toFixed(2))).toEqual(["1000.00", "1000.00"]);
  });

  it("enforces checks, foreign keys, uniqueness, and transaction rollback", async () => {
    const [from, to] = await createAccounts(2);
    await expect(
      prisma.acidAccount.create({ data: { balance: "-1.00" } }),
    ).rejects.toThrow();
    await expect(
      prisma.acidTransfer.create({
        data: { requestId: "orphan", fromId: 900_000, toId: to.id, amount: "1.00" },
      }),
    ).rejects.toThrow();

    await prisma.acidTransfer.create({
      data: { requestId: "unique-transfer", fromId: from.id, toId: to.id, amount: "1.00" },
    });
    await expect(
      prisma.acidTransfer.create({
        data: { requestId: "unique-transfer", fromId: from.id, toId: to.id, amount: "1.00" },
      }),
    ).rejects.toThrow();

    await expect(
      withTx(async (tx) => {
        await tx.acidTransfer.create({
          data: { requestId: "atomic-unique", fromId: from.id, toId: to.id, amount: "1.00" },
        });
        await tx.acidTransfer.create({
          data: { requestId: "atomic-unique", fromId: from.id, toId: to.id, amount: "1.00" },
        });
      }),
    ).rejects.toThrow();
    expect(await prisma.acidTransfer.count({ where: { requestId: "atomic-unique" } })).toBe(0);

    await expect(
      prisma.acidTransfer.create({
        data: { requestId: "same-account", fromId: from.id, toId: from.id, amount: "1.00" },
      }),
    ).rejects.toThrow();
  });

  it("shows a committed partial effect without a transaction", async () => {
    const [from, to] = await createAccounts(2);
    await prisma.acidTransfer.create({
      data: { requestId: "non-atomic-control", fromId: from.id, toId: to.id, amount: "1.00" },
    });
    await expect(
      prisma.acidTransfer.create({
        data: { requestId: "non-atomic-control", fromId: from.id, toId: to.id, amount: "1.00" },
      }),
    ).rejects.toThrow();
    expect(await prisma.acidTransfer.count({ where: { requestId: "non-atomic-control" } })).toBe(1);
  });

  it("prevents lost updates while the read-modify-write control loses increments", async () => {
    const [{ id }] = await createAccounts(1, "0.00");
    for (let offset = 0; offset < 200; offset += 8) {
      await Promise.all(
        Array.from({ length: 8 }, () =>
          withTx(
            (tx) =>
              tx.acidAccount.update({
                where: { id },
                data: { balance: { increment: "1.00" } },
              }),
            txOptions,
          ),
        ),
      );
    }
    expect((await prisma.acidAccount.findUniqueOrThrow({ where: { id } })).balance.toFixed(2))
      .toBe("200.00");

    await prisma.acidAccount.update({ where: { id }, data: { balance: "0.00" } });
    const readersReady = barrier(20);
    await Promise.all(
      Array.from({ length: 20 }, async () => {
        const row = await prisma.acidAccount.findUniqueOrThrow({ where: { id } });
        const staleValue = row.balance.plus("1.00");
        await readersReady();
        await prisma.acidAccount.update({
          where: { id },
          data: { balance: staleValue },
        });
      }),
    );
    expect((await prisma.acidAccount.findUniqueOrThrow({ where: { id } })).balance.toFixed(2))
      .toBe("1.00");
  });

  it("retries a real deadlock and avoids deadlocks with a consistent lock order", async () => {
    const direct = await runDeadlockPair((fn) =>
      prisma.$transaction(fn, { ...txOptions, isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }),
    );
    const directErrors = direct
      .filter((result): result is PromiseRejectedResult => result.status === "rejected")
      .map(({ reason }) => reason);
    expect(directErrors).toHaveLength(1);
    expect(findSqlState(directErrors[0])).toBe("40P01");

    await prisma.acidAccount.deleteMany();
    await createAccounts(2);
    const retryLog = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const retried = await runDeadlockPair((fn) =>
        withTx(fn, { ...txOptions, maxAttempts: 5 }),
      );
      expect(retried.every((result) => result.status === "fulfilled")).toBe(true);
      expect(retryLog.mock.calls.some(([, details]) => {
        const log = details as { sqlstate?: string };
        return log.sqlstate === "40P01" || log.sqlstate === "unavailable";
      })).toBe(true);

      retryLog.mockClear();
      const [first, second] = await prisma.acidAccount.findMany({
        orderBy: { id: "asc" },
        select: { id: true },
      });
      await Promise.all(
        [0, 1].map((index) =>
          withTx(async (tx) => {
            const ids = [first.id, second.id].sort((a, b) => a - b);
            await tx.$queryRaw`SELECT "id" FROM "AcidAccount" WHERE "id" = ${ids[0]} FOR UPDATE`;
            await sleep(50);
            await tx.$queryRaw`SELECT "id" FROM "AcidAccount" WHERE "id" = ${ids[1]} FOR UPDATE`;
            await tx.acidAccount.update({
              where: { id: index === 0 ? first.id : second.id },
              data: { version: { increment: 1 } },
            });
          }, txOptions),
        ),
      );
      expect(retryLog).not.toHaveBeenCalled();
    } finally {
      retryLog.mockRestore();
    }
  });

  it("proves write skew at READ COMMITTED and retries SQLSTATE 40001 at SERIALIZABLE", async () => {
    const readCommitted = await runWriteSkewPair(
      (fn) => prisma.$transaction(fn, { ...txOptions, isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }),
    );
    expect(readCommitted.every((result) => result.status === "fulfilled")).toBe(true);
    expect(await prisma.acidAccount.count({ where: { balance: { gt: 0 } } })).toBe(0);

    await prisma.acidAccount.deleteMany();
    const serializableDirect = await provokeSerializableWriteSkew();
    const serializationErrors = serializableDirect
      .filter((result): result is PromiseRejectedResult => result.status === "rejected")
      .map(({ reason }) => reason);
    expect(serializationErrors).toHaveLength(1);
    expect(findSqlState(serializationErrors[0])).toBe("40001");

    await prisma.acidAccount.deleteMany();
    const retryLog = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const serializableRetried = await runWriteSkewPair(
        (fn) =>
          withTx(fn, {
            ...txOptions,
            isolation: Prisma.TransactionIsolationLevel.Serializable,
            maxAttempts: 5,
          }),
      );
      expect(serializableRetried.every((result) => result.status === "fulfilled")).toBe(true);
      expect(await prisma.acidAccount.count({ where: { balance: { gt: 0 } } })).toBe(1);
      expect(retryLog).toHaveBeenCalled();
      expect(retryLog.mock.calls.some(([, details]) => {
        const log = details as { sqlstate?: string };
        return log.sqlstate === "unavailable" || log.sqlstate === "40001";
      })).toBe(true);
    } finally {
      retryLog.mockRestore();
    }
  });

  it("keeps balances and ledger conserved across 1,000 concurrent, fault-injected transfers", async () => {
    const accounts = await createAccounts(50, "1000.00");
    const requests = Array.from({ length: 1000 }, (_, index) => {
      const fromIndex = randomInt(accounts.length);
      let toIndex = randomInt(accounts.length - 1);
      if (toIndex >= fromIndex) {
        toIndex += 1;
      }
      return {
        requestId: `acid-transfer-${randomUUID()}-${index}`,
        fromId: accounts[fromIndex].id,
        toId: accounts[toIndex].id,
        cents: randomInt(1, 26),
        inject: randomInt(20) === 0,
      };
    });

    await Promise.all(
      Array.from({ length: 50 }, async (_, worker) => {
        for (let index = worker * 20; index < worker * 20 + 20; index += 1) {
          const item = requests[index];
          await transfer(item.requestId, item.fromId, item.toId, item.cents, item.inject);
        }
      }),
    );

    const totals = await prisma.acidAccount.aggregate({ _sum: { balance: true } });
    expect(totals._sum.balance?.toFixed(2)).toBe("50000.00");
    expect(await prisma.acidAccount.count({ where: { balance: { lt: 0 } } })).toBe(0);
    const debits = await prisma.acidLedger.aggregate({
      where: { amount: { lt: 0 } },
      _sum: { amount: true },
    });
    const credits = await prisma.acidLedger.aggregate({
      where: { amount: { gt: 0 } },
      _sum: { amount: true },
    });
    expect(debits._sum.amount?.abs().toFixed(2)).toBe(credits._sum.amount?.toFixed(2));
    expect(await prisma.acidTransfer.count()).toBe(1000);
    expect(
      await prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(DISTINCT "requestId") AS count FROM "AcidTransfer"
      `,
    ).toEqual([{ count: BigInt(1000) }]);
    expect(
      await prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*) AS count
        FROM "AcidLedger" l
        LEFT JOIN "AcidTransfer" t ON t."id" = l."transferId"
        LEFT JOIN "AcidAccount" a ON a."id" = l."accountId"
        WHERE t."id" IS NULL OR a."id" IS NULL
      `,
    ).toEqual([{ count: BigInt(0) }]);
  });

  it("applies a concurrent idempotent request once and rejects hash reuse", async () => {
    const [{ id }] = await createAccounts(1, "0.00");
    let executions = 0;
    const operation = async (tx: Prisma.TransactionClient) => {
      executions += 1;
      await tx.acidAccount.update({
        where: { id },
        data: { balance: { increment: "1.00" } },
      });
      return { status: 201, body: { created: true, ordinal: executions } };
    };

    const responses = await Promise.all(
      Array.from({ length: 20 }, () =>
        withIdempotency({ key: "shared-idempotency-key", requestHash: "a".repeat(64) }, operation),
      ),
    );
    expect(executions).toBe(1);
    expect(new Set(responses.map((response) => JSON.stringify(response))).size).toBe(1);
    expect((await prisma.acidAccount.findUniqueOrThrow({ where: { id } })).balance.toFixed(2))
      .toBe("1.00");
    const replay = await withIdempotency(
      { key: "shared-idempotency-key", requestHash: "a".repeat(64) },
      operation,
    );
    expect(replay).toEqual(responses[0]);
    expect(executions).toBe(1);

    await prisma.$transaction(operation);
    await prisma.$transaction(operation);
    expect((await prisma.acidAccount.findUniqueOrThrow({ where: { id } })).balance.toFixed(2))
      .toBe("3.00");
    expect(executions).toBe(3);
    await expect(
      withIdempotency(
        { key: "shared-idempotency-key", requestHash: "b".repeat(64) },
        operation,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("reuses an idempotency key only after its seven-day replay window expires", async () => {
    const [{ id }] = await createAccounts(1, "0.00");
    const key = "expired-replay-window-key";
    await prisma.idempotencyKey.create({
      data: {
        key,
        requestHash: "a".repeat(64),
        status: 200,
        response: { previouslyProcessed: true },
        expiresAt: new Date(Date.now() - 1000),
      },
    });

    let executions = 0;
    const operation = async (tx: Prisma.TransactionClient) => {
      executions += 1;
      await tx.acidAccount.update({
        where: { id },
        data: { balance: { increment: "1.00" } },
      });
      return { status: 201, body: { created: true } };
    };
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        withIdempotency({ key, requestHash: "b".repeat(64) }, operation),
      ),
    );

    expect(new Set(results.map((result) => JSON.stringify(result))).size).toBe(1);
    expect(executions).toBe(1);
    expect((await prisma.idempotencyKey.findUniqueOrThrow({ where: { key } })).expiresAt.getTime())
      .toBeGreaterThan(Date.now() + 6 * 24 * 60 * 60 * 1000);
    expect((await prisma.acidAccount.findUniqueOrThrow({ where: { id } })).balance.toFixed(2))
      .toBe("1.00");
  });

  it("enforces timeouts, DML-only access, and migration-table denial", async () => {
    const [{ id }] = await createAccounts(1);
    const [{ statement_timeout: statementTimeout }] = await prisma.$queryRaw<
      Array<{ statement_timeout: string }>
    >`SHOW statement_timeout`;
    expect(statementTimeout).toBe("15s");

    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout = '100ms'`;
        await tx.$queryRaw`SELECT pg_sleep(1)`;
      }),
    ).rejects.toThrow();

    let signalLocked!: () => void;
    const locked = new Promise<void>((resolve) => {
      signalLocked = resolve;
    });
    let releaseLock!: () => void;
    const holdLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "AcidAccount" WHERE "id" = ${id} FOR UPDATE`;
      signalLocked();
      await holdLock;
    });
    await locked;
    try {
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
          await tx.acidAccount.update({ where: { id }, data: { version: { increment: 1 } } });
        }),
      ).rejects.toThrow();
    } finally {
      releaseLock();
      await holder;
    }

    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL idle_in_transaction_session_timeout = '300ms'`;
        await sleep(700);
        await tx.$queryRaw`SELECT 1`;
      }),
    ).rejects.toThrow();

    await expect(prisma.$queryRaw`SELECT * FROM "_prisma_migrations"`).rejects.toThrow();
    await expect(
      prisma.$executeRaw`CREATE TABLE public."AcidForbidden" ("id" integer)`,
    ).rejects.toThrow();
    await expect(
      prisma.$executeRaw`ALTER TABLE "AcidAccount" ADD COLUMN "forbidden" integer`,
    ).rejects.toThrow();
    await expect(prisma.$executeRaw`DROP TABLE "AcidAccount"`).rejects.toThrow();
    await expect(prisma.$executeRaw`TRUNCATE TABLE "AcidAccount"`).rejects.toThrow();
  });

  it("reports READ COMMITTED versus SERIALIZABLE contention on the dev laptop", async () => {
    const [{ id }] = await createAccounts(1, "0.00");
    const benchmark = async (
      isolation:
        | typeof Prisma.TransactionIsolationLevel.ReadCommitted
        | typeof Prisma.TransactionIsolationLevel.Serializable,
    ) => {
      const operationCount = 100;
      await prisma.acidAccount.update({ where: { id }, data: { balance: "0.00" } });
      const retryLog = vi.spyOn(console, "warn").mockImplementation(() => {});
      const durations: number[] = [];
      const started = performance.now();
      try {
        for (let offset = 0; offset < operationCount; offset += 2) {
          await Promise.all(
            Array.from({ length: 2 }, async () => {
              const requestStarted = performance.now();
              await withTx(
                (tx) =>
                  tx.acidAccount.update({
                    where: { id },
                    data: { balance: { increment: "1.00" } },
                  }),
                { ...txOptions, isolation },
              );
              durations.push(performance.now() - requestStarted);
            }),
          );
        }
        durations.sort((a, b) => a - b);
        const retries = retryLog.mock.calls.length;
        return {
          throughput: operationCount / ((performance.now() - started) / 1000),
          p95: durations[Math.ceil(durations.length * 0.95) - 1],
          retries,
          retryRatePercent: (retries / operationCount) * 100,
        };
      } finally {
        retryLog.mockRestore();
      }
    };

    const readCommitted = await benchmark(Prisma.TransactionIsolationLevel.ReadCommitted);
    const serializable = await benchmark(Prisma.TransactionIsolationLevel.Serializable);
    expect((await prisma.acidAccount.findUniqueOrThrow({ where: { id } })).balance.toFixed(2))
      .toBe("100.00");
    console.info("[acid-benchmark:dev-laptop]", { readCommitted, serializable });
  });
});
