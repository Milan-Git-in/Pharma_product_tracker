import { createHash, randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { appendAuthAudit } from "./auth/audit";
import type { AuthUserDto } from "./auth/user";
import { verifyPasswordArgon2id } from "./auth/password";

type DbClient = PrismaClient | Prisma.TransactionClient;

export const SNAPSHOT_PAYLOAD_VERSION = 1;

/** Auto-snapshot cadence: 15 min production, 1 min development (SPEC R12). */
export function autoSnapshotIntervalMs(environment: NodeJS.ProcessEnv = process.env): number {
  return environment.NODE_ENV === "production" ? 15 * 60_000 : 60_000;
}

export class BackupError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
    this.name = "BackupError";
  }
}

function canonicalize(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, child]) => child !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, child]) => [key, canonicalize(child)]),
    );
  }
  return value;
}

export function checksumPayload(payload: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonicalize(payload)), "utf8")
    .digest("hex");
}

/**
 * Business tables captured in a snapshot, in dependency-safe order.
 * AuditEntry/AuditChainHead (append-only hash chain), AuthSession,
 * IdempotencyKey and BackupSnapshot itself are intentionally excluded.
 */
const TABLE_KEYS = [
  "department",
  "appUser",
  "location",
  "appGroup",
  "groupPermission",
  "userGroup",
  "userPasswordHistory",
  "userESignMeaning",
  "systemConfig",
  "barcodeFormat",
  "barcodeFormatSegment",
  "barcodeCounter",
  "barcodeAllocation",
  "workflowStage",
  "workflowTransition",
  "workflowStageRole",
  "signRouteStep",
  "holdRule",
  "rack",
  "rackRow",
  "equipment",
  "pallet",
  "binder",
  "productTray",
  "signature",
  "movementEvent",
  "coldRoomExcursion",
  "alertAck",
  "delivery",
  "deliveryItem",
  "aqlCheck",
] as const;

type TableKey = (typeof TABLE_KEYS)[number];

/** Delete order: children before parents (inverse of TABLE_KEYS dependency order). */
const DELETE_ORDER: TableKey[] = [
  "aqlCheck",
  "deliveryItem",
  "delivery",
  "alertAck",
  "coldRoomExcursion",
  "movementEvent",
  "signature",
  "productTray",
  "binder",
  "pallet",
  "rackRow",
  "rack",
  "equipment",
  "holdRule",
  "workflowStageRole",
  "workflowTransition",
  "signRouteStep",
  "workflowStage",
  "barcodeFormatSegment",
  "barcodeCounter",
  "barcodeFormat",
  "barcodeAllocation",
  "systemConfig",
  "userESignMeaning",
  "userPasswordHistory",
  "userGroup",
  "groupPermission",
  "appGroup",
  "location",
  "appUser",
  "department",
];

/** Insert order: parents before children. */
const INSERT_ORDER: TableKey[] = [
  "department",
  "appUser",
  "location",
  "appGroup",
  "groupPermission",
  "userGroup",
  "userPasswordHistory",
  "userESignMeaning",
  "systemConfig",
  "barcodeFormat",
  "barcodeFormatSegment",
  "barcodeCounter",
  "barcodeAllocation",
  "workflowStage",
  "workflowTransition",
  "workflowStageRole",
  "signRouteStep",
  "holdRule",
  "rack",
  "rackRow",
  "equipment",
  "pallet",
  "binder",
  "productTray",
  "signature",
  "movementEvent",
  "coldRoomExcursion",
  "alertAck",
  "delivery",
  "deliveryItem",
  "aqlCheck",
];

function sanitizeForJson(value: unknown): unknown {
  if (typeof value === "bigint") return Number(value);
  if (Prisma.Decimal.isDecimal(value)) return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(sanitizeForJson);
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (child === undefined) continue;
      out[key] = sanitizeForJson(child);
    }
    return out;
  }
  return value;
}

export type SnapshotPayload = {
  version: number;
  tables: Record<TableKey, unknown[]>;
};

export type SnapshotMeta = {
  id: string;
  at: string;
  type: "AUTO" | "MANUAL";
  counts: Record<string, number>;
  checksum: string;
  createdByUserId: string | null;
};

async function collectPayload(db: DbClient): Promise<SnapshotPayload> {
  const tables = {} as Record<TableKey, unknown[]>;
  for (const key of TABLE_KEYS) {
    const delegate = (db as unknown as Record<string, { findMany: (args?: unknown) => Promise<unknown[]> }>)[key];
    tables[key] = sanitizeForJson(await delegate.findMany({ take: 1_000_000 })) as unknown[];
  }
  return { version: SNAPSHOT_PAYLOAD_VERSION, tables };
}

function countsOf(payload: SnapshotPayload): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const key of TABLE_KEYS) counts[key] = payload.tables[key]?.length ?? 0;
  return counts;
}

export async function createSnapshot(
  db: DbClient,
  type: "AUTO" | "MANUAL",
  createdByUserId: string | null,
): Promise<SnapshotMeta & { payload: SnapshotPayload }> {
  const payload = await collectPayload(db);
  const checksum = checksumPayload(payload);
  const row = await db.backupSnapshot.create({
    data: {
      id: `bkp-${randomUUID()}`,
      at: new Date(),
      type,
      counts: countsOf(payload) as unknown as Prisma.InputJsonValue,
      checksum,
      payload: payload as unknown as Prisma.InputJsonValue,
      createdByUserId,
    },
  });
  return {
    id: row.id,
    at: row.at.toISOString(),
    type: row.type as "AUTO" | "MANUAL",
    counts: countsOf(payload),
    checksum,
    createdByUserId: row.createdByUserId,
    payload,
  };
}

export async function listSnapshots(db: DbClient, limit = 100): Promise<SnapshotMeta[]> {
  const rows = await db.backupSnapshot.findMany({
    orderBy: { at: "desc" },
    take: limit,
    select: {
      id: true,
      at: true,
      type: true,
      counts: true,
      checksum: true,
      createdByUserId: true,
    },
  });
  return rows.map((row) => ({
    id: row.id,
    at: row.at.toISOString(),
    type: row.type as "AUTO" | "MANUAL",
    counts: (row.counts ?? {}) as Record<string, number>,
    checksum: row.checksum,
    createdByUserId: row.createdByUserId,
  }));
}

export async function getSnapshot(db: DbClient, id: string) {
  return db.backupSnapshot.findUnique({ where: { id } });
}

export function verifySnapshotPayload(payload: unknown, checksum: string): boolean {
  return checksumPayload(payload) === checksum;
}

async function restoreTables(
  tx: Prisma.TransactionClient,
  payload: SnapshotPayload,
): Promise<void> {
  if (!payload || payload.version !== SNAPSHOT_PAYLOAD_VERSION || !payload.tables) {
    throw new BackupError("INVALID_SNAPSHOT", "Snapshot payload version is not supported.", 422);
  }

  for (const key of DELETE_ORDER) {
    const delegate = (tx as unknown as Record<string, { deleteMany: (args?: unknown) => Promise<unknown> }>)[key];
    await delegate.deleteMany({});
  }

  for (const key of INSERT_ORDER) {
    const rows = payload.tables[key];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    const delegate = (tx as unknown as Record<string, { createMany: (args: unknown) => Promise<unknown> }>)[key];
    await delegate.createMany({ data: rows });
  }
}

/**
 * Restore a snapshot inside the caller's idempotent transaction.
 * Verifies the checksum, requires password re-entry (SPEC R12), wipes all
 * sessions, and writes an audit entry. Audit history itself is never
 * restored — the hash chain must remain intact.
 */
export async function restoreSnapshot(
  tx: Prisma.TransactionClient,
  snapshotId: string,
  password: string,
  actor: AuthUserDto,
): Promise<{ restored: true; snapshotId: string; counts: Record<string, number> }> {
  const snapshot = await tx.backupSnapshot.findUnique({ where: { id: snapshotId } });
  if (!snapshot) {
    throw new BackupError("NOT_FOUND", `Backup snapshot ${snapshotId} was not found.`, 404);
  }
  const payload = snapshot.payload as unknown as SnapshotPayload;
  if (!verifySnapshotPayload(payload, snapshot.checksum)) {
    throw new BackupError("CHECKSUM_MISMATCH", "Snapshot checksum verification failed; restore aborted.", 422);
  }

  const signer = await tx.appUser.findUnique({
    where: { userId: actor.userId },
    select: { passwordHash: true, status: true },
  });
  if (!signer || signer.status !== "ACTIVE") {
    throw new BackupError("SIGNER_INACTIVE", "The restoring account is not active.", 403);
  }
  if (!(await verifyPasswordArgon2id(password, signer.passwordHash))) {
    await appendAuthAudit(tx, {
      actorUserId: actor.userId,
      actorFullName: actor.fullName,
      action: "BACKUP_RESTORE_REJECTED",
      entityType: "BACKUP",
      entityId: snapshotId,
      reason: "Password re-entry failed during backup restore",
    });
    throw new BackupError("AUTH_FAILED", "Password verification failed. Restore aborted.", 401);
  }

  await restoreTables(tx, payload);
  await tx.authSession.deleteMany({});

  const counts = countsOf(payload);
  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "BACKUP_RESTORED",
    entityType: "BACKUP",
    entityId: snapshotId,
    newValue: {
      snapshotAt: snapshot.at.toISOString(),
      snapshotType: snapshot.type,
      counts,
      sessionsRevoked: true,
    } as unknown as Prisma.InputJsonValue,
    reason: "Full system restore from verified backup snapshot",
  });

  return { restored: true, snapshotId, counts };
}

