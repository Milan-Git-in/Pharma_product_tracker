import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";

const GENESIS_HASH = "0".repeat(64);
const AUDIT_CHAIN_LOCK_ID = BigInt("721846238912345678");

function canonicalize(value: unknown): unknown {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, child]) => child !== undefined)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, child]) => [key, canonicalize(child)]),
    );
  }
  return value;
}

export type AuditHashInput = {
  seq: bigint;
  at: Date;
  actorUserId: string;
  actorFullName: string;
  action: string;
  entityType: string;
  entityId: string;
  field: string | null;
  oldValue: Prisma.JsonValue | Prisma.InputJsonValue | null;
  newValue: Prisma.JsonValue | Prisma.InputJsonValue | null;
  reason: string | null;
  productSnapshot: string | null;
  lotNoSnapshot: string | null;
  batchNoSnapshot: string | null;
  hashVersion: number;
  previousHash: string;
};

export function calculateAuditHash(entry: AuditHashInput): string {
  const canonicalEntry = {
    version: entry.hashVersion,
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
    previousHash: entry.previousHash,
  };
  return createHash("sha256")
    .update(JSON.stringify(canonicalize(canonicalEntry)), "utf8")
    .digest("hex");
}

export async function appendAuthAudit(
  tx: Prisma.TransactionClient,
  entry: {
    actorUserId: string;
    actorFullName: string;
    action: string;
    entityType?: string;
    entityId: string;
    field?: string;
    oldValue?: Prisma.InputJsonValue;
    reason: string;
    newValue?: Prisma.InputJsonValue;
  },
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${AUDIT_CHAIN_LOCK_ID})`;
  const head = await tx.auditChainHead.upsert({
    where: { id: 1 },
    create: { id: 1, currentSeq: BigInt(0), currentHash: GENESIS_HASH },
    update: {},
  });

  const sequenceRows = await tx.$queryRaw<Array<{ sequence: bigint }>>`
    SELECT nextval(pg_get_serial_sequence('"AuditEntry"', 'seq'))::bigint AS sequence
  `;
  const sequence = sequenceRows[0]?.sequence;
  if (sequence === undefined) {
    throw new Error("Could not allocate an audit sequence.");
  }

  const at = new Date();
  const previousHash = head.currentHash.trim();
  const hashInput: AuditHashInput = {
    hashVersion: 1,
    seq: sequence,
    at,
    actorUserId: entry.actorUserId,
    actorFullName: entry.actorFullName,
    action: entry.action,
    entityType: entry.entityType ?? (entry.action === "ACCOUNT_LOCKED" ? "USER" : "SESSION"),
    entityId: entry.entityId,
    field: entry.field ?? null,
    oldValue: entry.oldValue ?? null,
    newValue: entry.newValue ?? null,
    reason: entry.reason,
    productSnapshot: null,
    lotNoSnapshot: null,
    batchNoSnapshot: null,
    previousHash,
  };
  const hash = calculateAuditHash(hashInput);

  await tx.auditEntry.create({
    data: {
      seq: sequence,
      at,
      actorUserId: entry.actorUserId,
      actorFullName: entry.actorFullName,
      action: entry.action,
      entityType: hashInput.entityType,
      entityId: entry.entityId,
      field: entry.field,
      oldValue: entry.oldValue,
      newValue: entry.newValue,
      reason: entry.reason,
      hashVersion: 1,
      previousHash,
      hash,
    },
  });

  await tx.auditChainHead.update({
    where: { id: 1 },
    data: {
      currentSeq: sequence,
      lastEntrySeq: sequence,
      currentHash: hash,
    },
  });
}
