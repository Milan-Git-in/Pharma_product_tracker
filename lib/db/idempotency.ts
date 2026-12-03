import { Prisma } from "@prisma/client";
import { withTx } from "./tx";

export const IDEMPOTENCY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export class IdempotencyConflictError extends Error {
  readonly statusCode = 409;

  constructor() {
    super("The idempotency key was already used for a different request.");
    this.name = "IdempotencyConflictError";
  }
}

export type IdempotentResponse = {
  status: number;
  body: Prisma.InputJsonValue | Prisma.JsonValue;
};

type IdempotencyOptions = {
  key: string;
  requestHash: string;
};

export async function withIdempotency(
  { key, requestHash }: IdempotencyOptions,
  operation: (tx: Prisma.TransactionClient) => Promise<{
    status: number;
    body: Prisma.InputJsonValue;
  }>,
): Promise<IdempotentResponse> {
  return withTx(async (tx) => {
    const now = new Date();
    const pendingRecord = {
      key,
      requestHash,
      status: 0,
      response: {},
      expiresAt: new Date(now.getTime() + IDEMPOTENCY_RETENTION_MS),
    };
    const insertPendingRecord = () => tx.idempotencyKey.createMany({
      data: [pendingRecord],
      skipDuplicates: true,
    });

    let inserted = await insertPendingRecord();

    if (inserted.count === 0) {
      let existing = await tx.idempotencyKey.findUnique({ where: { key } });
      if (!existing) {
        throw new Error("Conflicting idempotency key was not visible after insert.");
      }
      if (existing.expiresAt <= now) {
        await tx.idempotencyKey.deleteMany({
          where: { key, expiresAt: { lte: now } },
        });
        inserted = await insertPendingRecord();
      }
      if (inserted.count === 0) {
        existing = await tx.idempotencyKey.findUnique({ where: { key } });
        if (!existing) {
          throw new Error("Conflicting idempotency key was not visible after retry.");
        }
        if (existing.requestHash !== requestHash) {
          throw new IdempotencyConflictError();
        }
        if (existing.status === 0) {
          throw new Error("An incomplete idempotency response was committed.");
        }
        return { status: existing.status, body: existing.response };
      }
    }

    const response = await operation(tx);
    await tx.idempotencyKey.update({
      where: { key },
      data: { status: response.status, response: response.body },
    });
    return response;
  });
}
