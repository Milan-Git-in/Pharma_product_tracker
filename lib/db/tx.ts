import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";

type TxIsolation =
  | typeof Prisma.TransactionIsolationLevel.ReadCommitted
  | typeof Prisma.TransactionIsolationLevel.RepeatableRead
  | typeof Prisma.TransactionIsolationLevel.Serializable;

type TxOptions = {
  isolation?: TxIsolation;
  maxWait?: number;
  timeout?: number;
  maxAttempts?: number;
};

type RetryDecision = {
  retryable: boolean;
  sqlstate?: string;
  prismaCode?: string;
};

const retryableSqlStates = new Set(["40001", "40P01"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getRetryDecision(error: unknown): RetryDecision {
  const pending: unknown[] = [error];
  const seen = new Set<object>();
  let prismaP2034 = false;
  let prismaCode: string | undefined;

  while (pending.length > 0) {
    const value = pending.pop();
    if (!isRecord(value) || seen.has(value)) {
      continue;
    }
    seen.add(value);

    if (typeof value.code === "string") {
      if (retryableSqlStates.has(value.code)) {
        return { retryable: true, sqlstate: value.code, prismaCode };
      }
      if (value.code === "P2034") {
        prismaP2034 = true;
        prismaCode = value.code;
      }
    }

    for (const field of ["sqlState", "sqlstate", "code"]) {
      const state = value[field];
      if (typeof state === "string" && retryableSqlStates.has(state)) {
        return { retryable: true, sqlstate: state, prismaCode };
      }
    }

    if (typeof value.message === "string") {
      const match = value.message.match(/\b(40001|40P01)\b/i);
      if (match) {
        const sqlstate = match[1].toUpperCase();
        return { retryable: true, sqlstate, prismaCode };
      }
    }

    for (const field of ["meta", "cause", "originalError", "driverAdapterError"]) {
      if (value[field] !== undefined) {
        pending.push(value[field]);
      }
    }
  }

  if (prismaP2034) {
    return { retryable: true, prismaCode };
  }

  return { retryable: false, prismaCode };
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

// The callback may run more than once; keep side effects outside it.
export async function withTx<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  {
    isolation = Prisma.TransactionIsolationLevel.ReadCommitted,
    maxWait = 5000,
    timeout = 10000,
    maxAttempts = 5,
  }: TxOptions = {},
): Promise<T> {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new RangeError("maxAttempts must be a positive integer.");
  }

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: isolation,
        maxWait,
        timeout,
      });
    } catch (error) {
      const decision = getRetryDecision(error);
      if (!decision.retryable || attempt >= maxAttempts) {
        throw error;
      }

      console.warn("[db.tx] retrying transient transaction", {
        attempt,
        sqlstate: decision.sqlstate ?? "unavailable",
        prismaCode: decision.prismaCode,
      });
      const ceiling = Math.min(1000, 25 * 2 ** (attempt - 1));
      await sleep(Math.random() * ceiling);
    }
  }
}
