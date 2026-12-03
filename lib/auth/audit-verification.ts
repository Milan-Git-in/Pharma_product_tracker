import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { calculateAuditHash } from "./audit";

const GENESIS_HASH = "0".repeat(64);
const MAX_BATCH_SIZE = 5000;

export type AuditVerificationResult = {
  valid: boolean;
  entriesChecked: number;
  lastSequence: string | null;
  failure?: {
    code: "PREVIOUS_HASH_MISMATCH" | "ENTRY_HASH_MISMATCH" | "CHAIN_HEAD_MISMATCH";
    sequence?: string;
  };
};

export async function verifyAuditChainInTransaction(
  tx: Prisma.TransactionClient,
  batchSize = 1000,
): Promise<AuditVerificationResult> {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH_SIZE) {
    throw new RangeError(`Audit verification batchSize must be between 1 and ${MAX_BATCH_SIZE}.`);
  }

  let cursor = BigInt(0);
  let expectedHash = GENESIS_HASH;
  let lastSequence: bigint | null = null;
  let entriesChecked = 0;

  while (true) {
    const entries = await tx.auditEntry.findMany({
      where: { seq: { gt: cursor } },
      orderBy: { seq: "asc" },
      take: batchSize,
    });
    if (entries.length === 0) {
      break;
    }

    for (const entry of entries) {
      const sequence = entry.seq.toString();
      if (entry.previousHash.trim() !== expectedHash) {
        return {
          valid: false,
          entriesChecked,
          lastSequence: lastSequence?.toString() ?? null,
          failure: { code: "PREVIOUS_HASH_MISMATCH", sequence },
        };
      }

      const calculatedHash = calculateAuditHash({
        seq: entry.seq,
        at: entry.at,
        actorUserId: entry.actorUserId,
        actorFullName: entry.actorFullName,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        field: entry.field,
        oldValue: entry.oldValue,
        newValue: entry.newValue,
        reason: entry.reason,
        productSnapshot: entry.productSnapshot,
        lotNoSnapshot: entry.lotNoSnapshot,
        batchNoSnapshot: entry.batchNoSnapshot,
        hashVersion: entry.hashVersion,
        previousHash: entry.previousHash.trim(),
      });
      if (calculatedHash !== entry.hash.trim()) {
        return {
          valid: false,
          entriesChecked,
          lastSequence: lastSequence?.toString() ?? null,
          failure: { code: "ENTRY_HASH_MISMATCH", sequence },
        };
      }

      expectedHash = entry.hash.trim();
      cursor = entry.seq;
      lastSequence = entry.seq;
      entriesChecked += 1;
    }
  }

  const head = await tx.auditChainHead.findUnique({ where: { id: 1 } });
  if (entriesChecked === 0) {
    const valid =
      !head ||
      (head.currentSeq === BigInt(0) &&
        head.lastEntrySeq === null &&
        head.currentHash.trim() === GENESIS_HASH);
    return {
      valid,
      entriesChecked,
      lastSequence: null,
      ...(valid ? {} : { failure: { code: "CHAIN_HEAD_MISMATCH" as const } }),
    };
  }

  const valid =
    !!head &&
    head.currentSeq === lastSequence &&
    head.lastEntrySeq === lastSequence &&
    head.currentHash.trim() === expectedHash;
  return {
    valid,
    entriesChecked,
    lastSequence: lastSequence?.toString() ?? null,
    ...(valid ? {} : { failure: { code: "CHAIN_HEAD_MISMATCH" as const } }),
  };
}

export async function verifyAuditChain(batchSize = 1000): Promise<AuditVerificationResult> {
  return prisma.$transaction(
    (tx) => verifyAuditChainInTransaction(tx, batchSize),
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      maxWait: 5000,
      timeout: 300_000,
    },
  );
}
