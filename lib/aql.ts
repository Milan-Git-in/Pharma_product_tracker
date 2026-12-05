import { randomUUID } from "node:crypto";
import { AqlOutcome, Prisma, PrismaClient, TrayInspectionStatus } from "@prisma/client";
import { appendAuthAudit } from "./auth/audit";
import type { AuthUserDto } from "./auth/user";
import { verifyPasswordArgon2id } from "./auth/password";
import { getWorkflowStages } from "./config/workflow";

type DbClient = PrismaClient | Prisma.TransactionClient;

export class AqlValidationError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export type AqlSampledTray = { trayId: string; trayNumber: number; vialsTaken: number };

export type AqlCheckDto = {
  id: string;
  binderId: string;
  outcome: AqlOutcome;
  sampledTrays: AqlSampledTray[];
  remarks: string | null;
  traysAffected: number;
  signedBy: string;
  signedByName: string;
  signedAt: string;
  undoneAt: string | null;
  undoneBy: string | null;
  undoneByName: string | null;
  createdAt: string;
};

export type AqlTraySummary = {
  trayId: string;
  trayNumber: number;
  stageId: string;
  stageName: string;
  inspectionStatus: TrayInspectionStatus | null;
  quantity: number | null;
  inspectedVialCount: number | null;
};

export type AqlEligibility = {
  eligible: boolean;
  reason: string | null;
  trays: AqlTraySummary[];
  suggestedSampleTrayIds: string[];
};

export type AqlPendingBatch = {
  binderId: string;
  productName: string;
  strength: string;
  lotNo: string;
  batchNo: string;
  trayCount: number;
};

type TrayRow = {
  id: string;
  trayNumber: number;
  stageId: string;
  inspectionStatus: TrayInspectionStatus | null;
  inspectedVialCount: number | null;
  uninspectedVialCount: number | null;
  quantity: unknown;
};

const TRAY_SELECT = {
  id: true,
  trayNumber: true,
  stageId: true,
  inspectionStatus: true,
  inspectedVialCount: true,
  uninspectedVialCount: true,
  quantity: true,
} as const;

function checkEligibility(
  trays: TrayRow[],
  endStageIds: Set<string>,
): { eligible: boolean; reason: string | null } {
  if (trays.length === 0) {
    return { eligible: false, reason: "This batch has no issued trays." };
  }
  const notInspected = trays.filter((tray) => tray.inspectionStatus !== "INSPECTED");
  if (notInspected.length > 0) {
    return {
      eligible: false,
      reason: `${notInspected.length} of ${trays.length} tray(s) are not fully inspected yet.`,
    };
  }
  const atFinal = trays.filter((tray) => endStageIds.has(tray.stageId));
  if (atFinal.length > 0) {
    return {
      eligible: false,
      reason: `${atFinal.length} tray(s) are already at a final stage.`,
    };
  }
  return { eligible: true, reason: null };
}

/** Top 2 / middle 2 / bottom 2 tray ids by tray number — the standard AQL sample draw. */
function suggestedSamples(trays: TrayRow[]): string[] {
  const sorted = [...trays].sort((a, b) => a.trayNumber - b.trayNumber);
  const n = sorted.length;
  if (n === 0) return [];
  const indexes = new Set<number>();
  const take = (from: number, count: number) => {
    for (let i = 0; i < count && from + i < n; i += 1) indexes.add(from + i);
  };
  take(0, 2);
  take(Math.max(0, Math.floor((n - 2) / 2)), 2);
  take(Math.max(0, n - 2), 2);
  return Array.from(indexes).sort((a, b) => a - b).map((index) => sorted[index].id);
}

async function endStageIdSet(db: DbClient): Promise<Set<string>> {
  const { stages } = await getWorkflowStages(db);
  return new Set(stages.filter((stage) => stage.kind === "END").map((stage) => stage.id));
}

export async function getAqlStatus(db: DbClient, binderId: string): Promise<{
  binder: { id: string; productName: string; strength: string; lotNo: string; batchNo: string } | null;
  eligibility: AqlEligibility;
  checks: AqlCheckDto[];
}> {
  const binder = await db.binder.findUnique({
    where: { id: binderId },
    select: { id: true, productName: true, strength: true, lotNo: true, batchNo: true },
  });
  if (!binder) {
    return {
      binder: null,
      eligibility: { eligible: false, reason: "Batch not found.", trays: [], suggestedSampleTrayIds: [] },
      checks: [],
    };
  }

  const [trays, endStageIds, checks, stageRows] = await Promise.all([
    db.productTray.findMany({ where: { binderId }, select: TRAY_SELECT, orderBy: { trayNumber: "asc" } }),
    endStageIdSet(db),
    listAqlChecks(db, binderId),
    db.workflowStage.findMany({ select: { id: true, name: true } }),
  ]);
  const stageName = new Map(stageRows.map((stage) => [stage.id, stage.name]));

  const verdict = checkEligibility(trays, endStageIds);
  return {
    binder,
    eligibility: {
      eligible: verdict.eligible,
      reason: verdict.reason,
      trays: trays.map((tray) => ({
        trayId: tray.id,
        trayNumber: tray.trayNumber,
        stageId: tray.stageId,
        stageName: stageName.get(tray.stageId) ?? tray.stageId,
        inspectionStatus: tray.inspectionStatus,
        quantity: tray.quantity === null ? null : Number(tray.quantity),
        inspectedVialCount: tray.inspectedVialCount,
      })),
      suggestedSampleTrayIds: verdict.eligible ? suggestedSamples(trays) : [],
    },
    checks,
  };
}

/**
 * Batches awaiting AQL: every tray fully inspected, none at a final stage,
 * and no active (non-undone) PASS check recorded yet.
 */
export async function listPendingAqlBatches(db: DbClient, limit = 200): Promise<AqlPendingBatch[]> {
  const [notInspected, atFinal, passed, withTrays] = await Promise.all([
    db.productTray.findMany({
      where: { NOT: { inspectionStatus: "INSPECTED" } },
      select: { binderId: true },
      distinct: ["binderId"],
    }),
    db.productTray.findMany({
      where: { stage: { kind: "END" } },
      select: { binderId: true },
      distinct: ["binderId"],
    }),
    db.aqlCheck.findMany({
      where: { outcome: "PASS", undoneAt: null },
      select: { binderId: true },
      distinct: ["binderId"],
    }),
    db.productTray.findMany({
      select: { binderId: true },
      distinct: ["binderId"],
    }),
  ]);

  const excluded = new Set([
    ...notInspected.map((row) => row.binderId),
    ...atFinal.map((row) => row.binderId),
    ...passed.map((row) => row.binderId),
  ]);
  const candidateIds = withTrays.map((row) => row.binderId).filter((id) => !excluded.has(id));
  if (candidateIds.length === 0) return [];

  const [binders, trayCounts] = await Promise.all([
    db.binder.findMany({
      where: { id: { in: candidateIds } },
      select: { id: true, productName: true, strength: true, lotNo: true, batchNo: true },
      orderBy: { createdAt: "desc" },
      take: Math.min(limit, 500),
    }),
    db.productTray.groupBy({
      by: ["binderId"],
      where: { binderId: { in: candidateIds } },
      _count: { _all: true },
    }),
  ]);
  const countByBinder = new Map(trayCounts.map((row) => [row.binderId, row._count._all]));
  return binders.map((binder) => ({
    binderId: binder.id,
    productName: binder.productName,
    strength: binder.strength,
    lotNo: binder.lotNo,
    batchNo: binder.batchNo,
    trayCount: countByBinder.get(binder.id) ?? 0,
  }));
}

const CHECK_INCLUDE = {
  signer: { select: { userId: true, fullName: true } },
  undoer: { select: { userId: true, fullName: true } },
} satisfies Prisma.AqlCheckInclude;

type CheckRow = Prisma.AqlCheckGetPayload<{ include: typeof CHECK_INCLUDE }>;

function parseSampledTrays(value: Prisma.JsonValue | null): AqlSampledTray[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (entry): entry is { trayId: string; trayNumber: number; vialsTaken?: number } =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as { trayId?: unknown }).trayId === "string" &&
        typeof (entry as { trayNumber?: unknown }).trayNumber === "number",
    )
    .map((entry) => ({
      trayId: entry.trayId,
      trayNumber: entry.trayNumber,
      vialsTaken: typeof entry.vialsTaken === "number" ? entry.vialsTaken : 0,
    }));
}

function toCheckDto(row: CheckRow): AqlCheckDto {
  const snapshot = Array.isArray(row.traySnapshot) ? row.traySnapshot : [];
  return {
    id: row.id,
    binderId: row.binderId,
    outcome: row.outcome,
    sampledTrays: parseSampledTrays(row.sampledTrayIds),
    remarks: row.remarks,
    traysAffected: snapshot.length,
    signedBy: row.signer.userId,
    signedByName: row.signer.fullName,
    signedAt: row.signedAt.toISOString(),
    undoneAt: row.undoneAt?.toISOString() ?? null,
    undoneBy: row.undoer?.userId ?? null,
    undoneByName: row.undoer?.fullName ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listAqlChecks(db: DbClient, binderId: string): Promise<AqlCheckDto[]> {
  const rows = await db.aqlCheck.findMany({
    where: { binderId },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: CHECK_INCLUDE,
  });
  return rows.map(toCheckDto);
}

async function verifyActorPassword(
  tx: Prisma.TransactionClient,
  actor: AuthUserDto,
  password: string,
  auditAction: string,
  entityType: string,
  entityId: string,
): Promise<void> {
  const user = await tx.appUser.findUnique({
    where: { userId: actor.userId },
    select: { passwordHash: true, status: true },
  });
  const ok =
    user !== null &&
    user.status === "ACTIVE" &&
    typeof password === "string" &&
    password.length > 0 &&
    password.length <= 1024 &&
    (await verifyPasswordArgon2id(password, user.passwordHash));
  if (!ok) {
    await appendAuthAudit(tx, {
      actorUserId: actor.userId,
      actorFullName: actor.fullName,
      action: auditAction,
      entityType,
      entityId,
      reason: "Password re-entry failed",
    });
    throw new AqlValidationError(401, "AUTH_FAILED", "Password verification failed.");
  }
}

function decimalToNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const num = value instanceof Prisma.Decimal ? value.toNumber() : Number(value);
  return Number.isFinite(num) ? num : null;
}

function integralCount(value: unknown): number | null {
  const num = decimalToNumber(value);
  return num !== null && Number.isSafeInteger(num) && num >= 0 ? num : null;
}

export type AqlSampleInput = { trayId: string; vialsTaken: number };

export async function createAqlCheck(
  tx: Prisma.TransactionClient,
  actor: AuthUserDto,
  input: {
    binderId: string;
    outcome: AqlOutcome;
    samples: AqlSampleInput[];
    remarks?: string | null;
    password: string;
  },
): Promise<{ check: AqlCheckDto }> {
  if (!actor.roles.includes("QA")) {
    throw new AqlValidationError(403, "FORBIDDEN", "Only QA personnel can sign AQL checks.");
  }
  if (input.outcome !== "PASS" && input.outcome !== "FAIL") {
    throw new AqlValidationError(400, "VALIDATION_ERROR", "Outcome must be PASS or FAIL.");
  }
  const remarks = typeof input.remarks === "string" && input.remarks.trim() ? input.remarks.trim().slice(0, 2000) : null;
  if (input.outcome === "FAIL" && (!remarks || remarks.length < 5)) {
    throw new AqlValidationError(400, "VALIDATION_ERROR", "Remarks of at least five characters are required for a failed AQL check.");
  }
  if (!Array.isArray(input.samples) || input.samples.length === 0 || input.samples.length > 100) {
    throw new AqlValidationError(400, "VALIDATION_ERROR", "Record at least one sampled tray (max 100).");
  }

  await verifyActorPassword(tx, actor, input.password, "AQL_PASSWORD_REJECTED", "BINDER", input.binderId);

  // Lock the binder, then its trays in id order for a consistent lock sequence.
  const lockedBinder = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "Binder" WHERE "id" = ${input.binderId} FOR UPDATE
  `;
  if (lockedBinder.length === 0) {
    throw new AqlValidationError(404, "NOT_FOUND", "Batch not found.");
  }
  const trays = await tx.$queryRaw<TrayRow[]>`
    SELECT "id", "trayNumber", "stageId", "inspectionStatus",
           "inspectedVialCount", "uninspectedVialCount", "quantity"::float8 AS "quantity"
    FROM "ProductTray"
    WHERE "binderId" = ${input.binderId}
    ORDER BY "id"
    FOR UPDATE
  `;

  const endStageIds = await endStageIdSet(tx);
  const verdict = checkEligibility(trays, endStageIds);
  if (!verdict.eligible) {
    throw new AqlValidationError(409, "AQL_NOT_ELIGIBLE", verdict.reason ?? "This batch is not eligible for AQL.");
  }

  const trayById = new Map(trays.map((tray) => [tray.id, tray]));
  const seenSamples = new Set<string>();
  const sampledTrays: AqlSampledTray[] = [];
  for (const sample of input.samples) {
    if (typeof sample?.trayId !== "string" || seenSamples.has(sample.trayId)) continue;
    const tray = trayById.get(sample.trayId);
    if (!tray) {
      throw new AqlValidationError(404, "TRAY_NOT_FOUND", `Sampled tray ${sample.trayId} does not belong to this batch.`);
    }
    const vialsTaken = Number.isSafeInteger(sample.vialsTaken) && sample.vialsTaken >= 0 ? sample.vialsTaken : null;
    if (vialsTaken === null || vialsTaken > 10_000) {
      throw new AqlValidationError(400, "VALIDATION_ERROR", `Vials taken for tray ${tray.trayNumber} must be a whole number between 0 and 10000.`);
    }
    seenSamples.add(sample.trayId);
    sampledTrays.push({ trayId: tray.id, trayNumber: tray.trayNumber, vialsTaken });
  }
  if (sampledTrays.length === 0) {
    throw new AqlValidationError(400, "VALIDATION_ERROR", "Record at least one sampled tray.");
  }

  // Dilution: sampled vials are consumed for testing, so each sampled tray's
  // quantity and inspected-vial count drop by the number of vials taken.
  // Runs for both PASS and FAIL — the vials are physically gone either way.
  for (const sample of sampledTrays) {
    if (sample.vialsTaken === 0) continue;
    const tray = trayById.get(sample.trayId)!;
    const quantity = decimalToNumber(tray.quantity);
    if (quantity === null) {
      throw new AqlValidationError(409, "NO_QUANTITY", `Tray ${tray.trayNumber} has no recorded quantity; cannot record diluted vials.`);
    }
    const inspected = integralCount(tray.inspectedVialCount);
    const uninspected = integralCount(tray.uninspectedVialCount);
    if (inspected !== null && uninspected !== null) {
      if (sample.vialsTaken > inspected) {
        throw new AqlValidationError(
          409,
          "DILUTION_EXCEEDS_INSPECTED",
          `Tray ${tray.trayNumber} only has ${inspected} inspected vial(s); cannot take ${sample.vialsTaken}.`,
        );
      }
      const updated = await tx.productTray.updateMany({
        where: { id: tray.id },
        data: {
          quantity: new Prisma.Decimal(quantity - sample.vialsTaken),
          inspectedVialCount: inspected - sample.vialsTaken,
          uninspectedVialCount: uninspected,
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) throw new AqlValidationError(409, "TRAY_CHANGED", "A sampled tray changed during the check. Retry.");
    } else {
      if (sample.vialsTaken > quantity) {
        throw new AqlValidationError(
          409,
          "DILUTION_EXCEEDS_QUANTITY",
          `Tray ${tray.trayNumber} only has ${quantity} vial(s); cannot take ${sample.vialsTaken}.`,
        );
      }
      const updated = await tx.productTray.updateMany({
        where: { id: tray.id },
        data: {
          quantity: new Prisma.Decimal(quantity - sample.vialsTaken),
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) throw new AqlValidationError(409, "TRAY_CHANGED", "A sampled tray changed during the check. Retry.");
    }
  }

  // Re-read post-dilution state: the FAIL snapshot must capture the state the
  // trays are in right before the uninspect reset (dilution is not undone).
  const postDilution = await tx.productTray.findMany({
    where: { binderId: input.binderId },
    select: {
      id: true,
      trayNumber: true,
      inspectionStatus: true,
      inspectedVialCount: true,
      uninspectedVialCount: true,
      quantity: true,
    },
    orderBy: { id: "asc" },
  });

  let traySnapshot: Prisma.InputJsonValue | null = null;
  let traysAffected = 0;

  if (input.outcome === "FAIL") {
    traySnapshot = postDilution.map((tray) => ({
      trayId: tray.id,
      trayNumber: tray.trayNumber,
      inspectionStatus: tray.inspectionStatus,
      inspectedVialCount: tray.inspectedVialCount,
      uninspectedVialCount: tray.uninspectedVialCount,
    })) as unknown as Prisma.InputJsonValue;

    // Group trays by quantity so each distinct count shape is one set-based update.
    const groups = new Map<string, { quantity: number | null; ids: string[] }>();
    for (const tray of postDilution) {
      const quantity = integralCount(tray.quantity);
      const key = quantity === null ? "null" : String(quantity);
      const group = groups.get(key) ?? { quantity, ids: [] };
      group.ids.push(tray.id);
      groups.set(key, group);
    }
    for (const group of Array.from(groups.values())) {
      const updated = await tx.productTray.updateMany({
        where: { id: { in: group.ids } },
        data: {
          inspectionStatus: "UNINSPECTED",
          inspectedVialCount: group.quantity === null ? null : 0,
          uninspectedVialCount: group.quantity,
          version: { increment: 1 },
        },
      });
      traysAffected += updated.count;
    }
  }

  const created = await tx.aqlCheck.create({
    data: {
      id: `aql-${randomUUID()}`,
      binderId: input.binderId,
      outcome: input.outcome,
      sampledTrayIds: sampledTrays as unknown as Prisma.InputJsonValue,
      remarks,
      traySnapshot: traySnapshot ?? Prisma.DbNull,
      signedBy: actor.userId,
    },
  });
  const check = await tx.aqlCheck.findUniqueOrThrow({
    where: { id: created.id },
    include: CHECK_INCLUDE,
  });

  const vialsTotal = sampledTrays.reduce((sum, tray) => sum + tray.vialsTaken, 0);
  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "AQL_CHECK_SIGNED",
    entityType: "BINDER",
    entityId: input.binderId,
    newValue: {
      checkId: check.id,
      outcome: input.outcome,
      sampledTrays,
      remarks,
      traysAffected,
      vialsTaken: vialsTotal,
    } as unknown as Prisma.InputJsonValue,
    reason: remarks ?? `AQL ${input.outcome} signed by QA`,
  });

  return { check: toCheckDto(check) };
}

export async function undoAqlCheck(
  tx: Prisma.TransactionClient,
  actor: AuthUserDto,
  checkId: string,
  password: string,
): Promise<{ check: AqlCheckDto }> {
  if (!actor.roles.includes("ADMIN")) {
    throw new AqlValidationError(403, "FORBIDDEN", "Only ADMIN can undo an AQL check.");
  }

  await verifyActorPassword(tx, actor, password, "AQL_UNDO_PASSWORD_REJECTED", "AQL_CHECK", checkId);

  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "AqlCheck" WHERE "id" = ${checkId} FOR UPDATE
  `;
  if (locked.length === 0) {
    throw new AqlValidationError(404, "NOT_FOUND", "AQL check not found.");
  }
  const check = await tx.aqlCheck.findUniqueOrThrow({ where: { id: checkId }, include: CHECK_INCLUDE });
  if (check.outcome !== "FAIL") {
    throw new AqlValidationError(409, "NOT_UNDOABLE", "Only failed AQL checks can be undone.");
  }
  if (check.undoneAt) {
    throw new AqlValidationError(409, "ALREADY_UNDONE", "This AQL check was already undone.");
  }
  if (!Array.isArray(check.traySnapshot)) {
    throw new AqlValidationError(409, "NO_SNAPSHOT", "This check has no tray snapshot to restore.");
  }

  const snapshot = check.traySnapshot as unknown as Array<{
    trayId: string;
    inspectionStatus: TrayInspectionStatus | null;
    inspectedVialCount: number | null;
    uninspectedVialCount: number | null;
  }>;

  // Lock affected trays in id order before restoring.
  const trayIds = snapshot.map((entry) => entry.trayId).sort();
  const lockedTrays = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "ProductTray" WHERE "id" IN (${Prisma.join(trayIds)}) ORDER BY "id" FOR UPDATE
  `;
  if (lockedTrays.length !== trayIds.length) {
    throw new AqlValidationError(409, "TRAY_MISSING", "One or more trays from the snapshot no longer exist.");
  }

  for (const entry of snapshot) {
    const restored = await tx.productTray.updateMany({
      where: { id: entry.trayId },
      data: {
        inspectionStatus: entry.inspectionStatus,
        inspectedVialCount: entry.inspectedVialCount,
        uninspectedVialCount: entry.uninspectedVialCount,
        version: { increment: 1 },
      },
    });
    if (restored.count !== 1) {
      throw new AqlValidationError(409, "TRAY_MISSING", `Tray ${entry.trayId} could not be restored.`);
    }
  }

  const undone = await tx.aqlCheck.update({
    where: { id: checkId },
    data: { undoneAt: new Date(), undoneBy: actor.userId },
    include: CHECK_INCLUDE,
  });

  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "AQL_CHECK_UNDONE",
    entityType: "AQL_CHECK",
    entityId: checkId,
    newValue: {
      binderId: check.binderId,
      outcome: check.outcome,
      restoredTrays: snapshot.length,
      originalSigner: check.signer.userId,
    } as unknown as Prisma.InputJsonValue,
    reason: "Admin undo of failed AQL check; tray inspection state restored from snapshot",
  });

  return { check: toCheckDto(undone) };
}
