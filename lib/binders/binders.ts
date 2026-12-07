import { randomUUID } from "node:crypto";
import { MovementEventType, Prisma, PrismaClient, TrayInspectionStatus } from "@prisma/client";
import { appendAuthAudit } from "../auth/audit";
import type { AuthUserDto } from "../auth/user";
import { getWorkflowStages, updateWorkflowStages } from "../config/workflow";
import { canonicalizeBarcode, generateBarcodes } from "../masters/masters";
import { addTrayStageSummaries } from "../../src/domain/binder-summary";
import { deriveInspectionStatus } from "../../src/domain/inspection-counts";
import { MAX_TRAYS_PER_BATCH } from "../../src/domain/barcode";
import type {
  Binder,
  BinderTraceData,
  Equipment,
  MovementEvent,
  NewBinderData,
  ProductTray,
  Role,
  StorageCrate,
} from "../../src/domain/types";

type DbClient = PrismaClient | Prisma.TransactionClient;

const MAX_BINDER_ROWS = 5_000;
const MAX_TRAY_ROWS = 10_000;
const MAX_EVENT_ROWS = 20_000;

export class BinderValidationError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
    this.name = "BinderValidationError";
  }
}

function validDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`));
}

function getProductIdentityKey(binder: { productCode?: string | null; productName: string; strength: string } | undefined): string | null {
  if (!binder) return null;
  const code = binder.productCode?.trim().toLowerCase();
  if (code) return `code:${code}`;
  return `name:${binder.productName.trim().toLowerCase()}|${binder.strength.trim().toLowerCase()}`;
}

async function getBarcodeMap(
  db: DbClient,
  entityType: "BINDER" | "TRAY" | "PALLET",
  entityIds: string[],
): Promise<Map<string, string>> {
  if (entityIds.length === 0) return new Map();
  const rows = await db.barcodeAllocation.findMany({
    where: { entityType, entityId: { in: entityIds } },
    select: { entityId: true, barcode: true },
  });
  return new Map(rows.map((r) => [r.entityId, r.barcode]));
}

async function generateBarcodeBatch(
  tx: Prisma.TransactionClient,
  entity: "BINDER" | "TRAY",
  count: number,
): Promise<string[]> {
  const barcodes: string[] = [];
  while (barcodes.length < count) {
    const batchSize = Math.min(500, count - barcodes.length);
    const batch = await generateBarcodes(tx, entity, batchSize, undefined);
    barcodes.push(...batch.barcodes);
  }
  return barcodes;
}

function mapBinderRow(
  b: {
    id: string;
    productName: string;
    strength: string;
    productCode: string | null;
    lotNo: string;
    batchNo: string;
    batchSize: string | null;
    trayCount: number | null;
    holdLimitMinutes: number | null;
    departmentId: string;
    receivedFromFillingAt: Date;
    stageId: string;
    locationId: string | null;
    equipmentId: string | null;
    rackId: string | null;
    coldRoomId: string | null;
    palletId: string | null;
    areaId: string | null;
    createdBy: string;
    createdAt: Date;
    updatedAt: Date;
    version: number;
    locked: boolean;
  },
  barcodeMap: Map<string, string>,
): Binder {
  return {
    id: b.id,
    productName: b.productName,
    strength: b.strength,
    ...(b.productCode ? { productCode: b.productCode } : {}),
    lotNo: b.lotNo,
    batchNo: b.batchNo,
    ...(b.batchSize ? { batchSize: b.batchSize } : {}),
    ...(b.trayCount !== null ? { trayCount: b.trayCount } : {}),
    ...(b.holdLimitMinutes !== null ? { holdLimitMinutes: b.holdLimitMinutes } : {}),
    barcode: barcodeMap.get(b.id) ?? b.id,
    departmentId: b.departmentId,
    receivedFromFillingAt: b.receivedFromFillingAt.toISOString(),
    stageId: b.stageId,
    ...(b.locationId ? { locationId: b.locationId } : {}),
    ...(b.equipmentId ? { equipmentId: b.equipmentId } : {}),
    ...(b.coldRoomId ? { coldRoomId: b.coldRoomId } : {}),
    ...(b.rackId ? { rackId: b.rackId } : {}),
    ...(b.palletId ? { palletId: b.palletId } : {}),
    ...(b.areaId ? { areaId: b.areaId } : {}),
    createdBy: b.createdBy,
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString(),
    version: b.version,
    locked: b.locked,
  };
}

function mapTrayRow(
  t: {
    id: string;
    binderId: string;
    trayNumber: number;
    quantity: Prisma.Decimal | null;
    creationDate: Date | null;
    expirationDate: Date | null;
    inspectionStatus: TrayInspectionStatus | null;
    palletId: string | null;
    stageId: string;
    locationId: string | null;
    equipmentId: string | null;
    rackId: string | null;
    createdAt: Date;
    updatedAt: Date;
    version: number;
    locked: boolean;
  },
  barcodeMap: Map<string, string>,
): ProductTray {
  return {
    id: t.id,
    binderId: t.binderId,
    trayNumber: t.trayNumber,
    barcode: barcodeMap.get(t.id) ?? t.id,
    ...(t.quantity !== null ? { quantity: Number(t.quantity) } : {}),
    ...(t.creationDate ? { creationDate: t.creationDate.toISOString().slice(0, 10) } : {}),
    ...(t.expirationDate ? { expirationDate: t.expirationDate.toISOString().slice(0, 10) } : {}),
    ...(t.inspectionStatus ? { inspectionStatus: t.inspectionStatus } : {}),
    ...(t.palletId ? { crateId: t.palletId } : {}),
    stageId: t.stageId,
    ...(t.locationId ? { locationId: t.locationId } : {}),
    ...(t.equipmentId ? { equipmentId: t.equipmentId } : {}),
    ...(t.rackId ? { rackId: t.rackId } : {}),
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    version: t.version,
    locked: t.locked,
  };
}

function mapEventRow(e: {
  id: string;
  binderId: string;
  trayId: string | null;
  type: MovementEventType;
  stageId: string | null;
  fromSnapshot: string | null;
  toSnapshot: string | null;
  locationId: string | null;
  locationName: string | null;
  equipmentId: string | null;
  rackId: string | null;
  remarks: string;
  at: Date;
  actorUserId: string;
  durationMs: bigint | null;
  quantitySnapshot: Prisma.Decimal | null;
  inspectedVialCountSnapshot: number | null;
  uninspectedVialCountSnapshot: number | null;
  inspectionStatusSnapshot: TrayInspectionStatus | null;
  dilutionVialCount: number | null;
}): MovementEvent {
  return {
    id: e.id,
    binderId: e.binderId,
    ...(e.trayId ? { trayId: e.trayId } : {}),
    type: e.type,
    ...(e.stageId ? { stageId: e.stageId } : {}),
    ...(e.fromSnapshot ? { from: e.fromSnapshot } : {}),
    ...(e.toSnapshot ? { to: e.toSnapshot } : {}),
    ...(e.locationId ? { locationId: e.locationId } : {}),
    ...(e.locationName ? { locationName: e.locationName } : {}),
    ...(e.equipmentId ? { equipmentId: e.equipmentId } : {}),
    ...(e.rackId ? { rackId: e.rackId } : {}),
    remarks: e.remarks,
    at: e.at.toISOString(),
    by: e.actorUserId,
    ...(e.durationMs !== null ? { durationMs: Number(e.durationMs) } : {}),
    ...(e.quantitySnapshot !== null ? { quantitySnapshot: Number(e.quantitySnapshot) } : {}),
    ...(e.inspectedVialCountSnapshot !== null ? { inspectedVialCountSnapshot: e.inspectedVialCountSnapshot } : {}),
    ...(e.uninspectedVialCountSnapshot !== null ? { uninspectedVialCountSnapshot: e.uninspectedVialCountSnapshot } : {}),
    ...(e.inspectionStatusSnapshot ? { inspectionStatusSnapshot: e.inspectionStatusSnapshot } : {}),
    ...(e.dilutionVialCount !== null ? { dilutionVialCount: e.dilutionVialCount } : {}),
  };
}

export async function getEquipmentList(db: DbClient): Promise<Equipment[]> {
  return db.equipment.findMany({
    select: { id: true, code: true, name: true, locationId: true, active: true },
    orderBy: { code: "asc" },
    take: MAX_BINDER_ROWS,
  });
}

export async function getBindersList(db: DbClient): Promise<Binder[]> {
  const [binderRows, trayRows, workflow] = await Promise.all([
    db.binder.findMany({
      orderBy: { createdAt: "desc" },
      take: MAX_BINDER_ROWS,
    }),
    db.productTray.findMany({
      select: {
        id: true,
        binderId: true,
        trayNumber: true,
        quantity: true,
        creationDate: true,
        expirationDate: true,
        inspectionStatus: true,
        palletId: true,
        stageId: true,
        locationId: true,
        equipmentId: true,
        rackId: true,
        createdAt: true,
        updatedAt: true,
        version: true,
        locked: true,
      },
      take: MAX_TRAY_ROWS,
    }),
    getWorkflowStages(db),
  ]);

  const [binderBarcodes, trayBarcodes] = await Promise.all([
    getBarcodeMap(db, "BINDER", binderRows.map((b) => b.id)),
    getBarcodeMap(db, "TRAY", trayRows.map((t) => t.id)),
  ]);

  const binders = binderRows.map((b) => mapBinderRow(b, binderBarcodes));
  const trays = trayRows.map((t) => mapTrayRow(t, trayBarcodes));
  return addTrayStageSummaries(binders, trays, workflow.stages);
}

export async function getBinderTraceById(db: DbClient, id: string): Promise<BinderTraceData> {
  const binderRow = await db.binder.findUnique({ where: { id } });
  if (!binderRow) {
    throw new BinderValidationError("NOT_FOUND", `Binder with ID ${id} not found.`, 404);
  }

  const [trayRows, eventRows, workflow, users] = await Promise.all([
    db.productTray.findMany({
      where: { binderId: id },
      orderBy: { trayNumber: "asc" },
      take: MAX_TRAY_ROWS,
    }),
    db.movementEvent.findMany({
      where: { binderId: id },
      orderBy: { at: "asc" },
      take: MAX_EVENT_ROWS,
    }),
    getWorkflowStages(db),
    db.appUser.findMany({
      select: { userId: true, fullName: true },
      take: 10_000,
    }),
  ]);

  const [binderBarcodes, trayBarcodes] = await Promise.all([
    getBarcodeMap(db, "BINDER", [binderRow.id]),
    getBarcodeMap(db, "TRAY", trayRows.map((t) => t.id)),
  ]);

  const binder = mapBinderRow(binderRow, binderBarcodes);
  const trays = trayRows.map((t) => mapTrayRow(t, trayBarcodes));
  const events = eventRows.map(mapEventRow);
  const summarizedBinder = addTrayStageSummaries([binder], trays, workflow.stages)[0];

  return {
    binder: summarizedBinder,
    trays,
    events,
    stages: [...workflow.stages].sort((a, b) => a.order - b.order),
    actors: users,
  };
}

export async function getBinderDetailBootstrap(
  db: DbClient,
  preferredBinderId?: string,
): Promise<{ binders: Binder[]; trace: BinderTraceData | null }> {
  const binders = await getBindersList(db);
  if (binders.length === 0) {
    return { binders, trace: null };
  }
  const selected = (preferredBinderId && binders.find((b) => b.id === preferredBinderId)) || binders[0];
  const trace = await getBinderTraceById(db, selected.id);
  return { binders, trace };
}

export async function createBinder(
  tx: Prisma.TransactionClient,
  payload: NewBinderData,
  actor: AuthUserDto,
): Promise<{ binder: Binder }> {
  const requiredFields: Array<[string, string | undefined]> = [
    ["productName", payload.productName],
    ["strength", payload.strength],
    ["productCode", payload.productCode],
    ["lotNo", payload.lotNo],
    ["batchNo", payload.batchNo],
    ["batchSize", payload.batchSize],
    ["departmentId", payload.departmentId],
    ["locationId", payload.locationId],
  ];
  const missing = requiredFields.find(([, val]) => !val || !val.trim());
  if (missing) {
    throw new BinderValidationError("VALIDATION_ERROR", `${missing[0]} is required.`);
  }
  if (!Number.isSafeInteger(payload.trayCount) || payload.trayCount < 1 || payload.trayCount > MAX_TRAYS_PER_BATCH) {
    throw new BinderValidationError("INVALID_TRAY_COUNT", `Tray count must be a whole number between 1 and ${MAX_TRAYS_PER_BATCH}.`);
  }
  if (
    payload.holdLimitMinutes !== undefined && payload.holdLimitMinutes !== null &&
    (!Number.isSafeInteger(payload.holdLimitMinutes) || payload.holdLimitMinutes < 1 || payload.holdLimitMinutes > 525_600)
  ) {
    throw new BinderValidationError("INVALID_HOLD_LIMIT", "Hold limit must be a whole number of minutes between 1 and 525600 (1 year), or empty for standard rules.");
  }
  if (!payload.remarks || payload.remarks.trim().length < 5) {
    throw new BinderValidationError("VALIDATION_ERROR", "Creation remarks must contain at least 5 characters.");
  }
  if (payload.equipmentId !== undefined && typeof payload.equipmentId !== "string") {
    throw new BinderValidationError("INVALID_EQUIPMENT", "Equipment ID must be a string.");
  }
  const equipmentId = payload.equipmentId?.trim();

  const lotNo = payload.lotNo.trim();
  const batchNo = payload.batchNo.trim();
  const lotNoCanonical = lotNo.toLowerCase();
  const batchNoCanonical = batchNo.toLowerCase();

  const existingDup = await tx.binder.findFirst({
    where: { OR: [{ lotNoCanonical }, { batchNoCanonical }] },
    select: { id: true },
  });
  if (existingDup) {
    throw new BinderValidationError("DUPLICATE_BATCH", "The lot number or batch number is already in use.", 409);
  }

  const [department, location, selectedEquipment] = await Promise.all([
    tx.department.findFirst({ where: { id: payload.departmentId, active: true }, select: { id: true } }),
    tx.location.findFirst({ where: { id: payload.locationId, active: true }, select: { id: true, name: true, type: true } }),
    equipmentId
      ? tx.equipment.findFirst({
          where: { id: equipmentId, locationId: payload.locationId, active: true },
          select: { id: true, code: true },
        })
      : Promise.resolve(null),
  ]);
  if (!department) throw new BinderValidationError("INVALID_DEPARTMENT", "Select an active department.");
  if (!location) throw new BinderValidationError("INVALID_LOCATION", "Select an active location.");
  if (equipmentId && !selectedEquipment) {
    throw new BinderValidationError("INVALID_EQUIPMENT", "Select equipment assigned to the chosen location.");
  }

  // Ensure workflow stages are persisted in PostgreSQL if not yet initialized
  const { stages } = await getWorkflowStages(tx);
  const stageDbCount = await tx.workflowStage.count({ where: { active: true } });
  if (stageDbCount === 0) {
    await updateWorkflowStages(tx, stages, actor, "Initialize default workflow stages for batch creation");
  }
  const initialStage = stages
    .filter((s) => s.kind === "START")
    .sort((a, b) => a.order - b.order)[0];
  if (!initialStage) {
    throw new BinderValidationError("WORKFLOW_NOT_CONFIGURED", "Configure a START stage before creating batches.");
  }

  const { barcodes } = await generateBarcodes(tx, "BINDER", 1, undefined);
  const barcode = barcodes[0];
  const id = `bnd-${randomUUID()}`;
  const now = new Date();

  const created = await tx.binder.create({
    data: {
      id,
      productName: payload.productName.trim(),
      strength: payload.strength.trim(),
      productCode: payload.productCode.trim(),
      lotNo,
      lotNoCanonical,
      batchNo,
      batchNoCanonical,
      batchSize: payload.batchSize.trim(),
      trayCount: payload.trayCount,
      holdLimitMinutes: payload.holdLimitMinutes ?? null,
      departmentId: department.id,
      receivedFromFillingAt: now,
      stageId: initialStage.id,
      locationId: location.id,
      equipmentId: selectedEquipment?.id ?? null,
      coldRoomId: location.type === "COLD_ROOM" ? location.id : null,
      areaId: location.type === "AREA" ? location.id : null,
      createdBy: actor.userId,
      version: 1,
      locked: false,
    },
  });

  await tx.barcodeAllocation.create({
    data: {
      entityType: "BINDER",
      entityId: id,
      barcode,
      canonicalBarcode: barcode.toLowerCase(),
    },
  });

  const remarks = payload.remarks.trim();
  await tx.movementEvent.createMany({
    data: [
      {
        id: `${id}-received`,
        binderId: id,
        type: "RECEIVED",
        stageId: initialStage.id,
        toSnapshot: initialStage.name,
        locationId: location.id,
        locationName: location.name,
        equipmentId: selectedEquipment?.id ?? null,
        remarks,
        at: now,
        actorUserId: actor.userId,
      },
      {
        id: `${id}-stage-enter`,
        binderId: id,
        type: "STAGE_ENTER",
        stageId: initialStage.id,
        toSnapshot: initialStage.name,
        locationId: location.id,
        locationName: location.name,
        equipmentId: selectedEquipment?.id ?? null,
        remarks,
        at: now,
        actorUserId: actor.userId,
      },
    ],
  });

  const binderDto = mapBinderRow(created, new Map([[id, barcode]]));
  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "BATCH_CREATED",
    entityType: "BINDER",
    entityId: id,
    newValue: {
      productName: binderDto.productName,
      productCode: binderDto.productCode,
      lotNo: binderDto.lotNo,
      batchNo: binderDto.batchNo,
      batchSize: binderDto.batchSize,
      trayCount: binderDto.trayCount,
      barcode,
      location: location.name,
      ...(selectedEquipment ? { equipment: selectedEquipment.code } : {}),
    } as unknown as Prisma.InputJsonValue,
    reason: remarks,
  });

  return { binder: binderDto };
}

export async function issueBinderBarcode(
  tx: Prisma.TransactionClient,
  binderId: string,
  actor: AuthUserDto,
  reason: string,
): Promise<{ binder: Binder }> {
  if (!reason || reason.trim().length < 5) {
    throw new BinderValidationError("VALIDATION_ERROR", "A reason of at least five characters is required.");
  }

  const lockedBinder = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "Binder" WHERE "id" = ${binderId} FOR UPDATE
  `;
  if (lockedBinder.length === 0) {
    throw new BinderValidationError("NOT_FOUND", `Binder with ID ${binderId} not found.`, 404);
  }

  const binder = await tx.binder.findUnique({ where: { id: binderId } });
  if (!binder) throw new BinderValidationError("NOT_FOUND", `Binder with ID ${binderId} not found.`, 404);
  if (binder.locked) {
    throw new BinderValidationError("BINDER_LOCKED", "This product record is locked and cannot be assigned a barcode.");
  }

  const existing = await tx.barcodeAllocation.findUnique({
    where: { entityType_entityId: { entityType: "BINDER", entityId: binderId } },
    select: { barcode: true },
  });
  if (existing) {
    throw new BinderValidationError("BARCODE_ALREADY_ISSUED", `Product barcode ${existing.barcode} has already been issued.`, 409);
  }

  const { barcodes } = await generateBarcodes(tx, "BINDER", 1, undefined);
  const barcode = barcodes[0];
  await tx.barcodeAllocation.create({
    data: {
      entityType: "BINDER",
      entityId: binderId,
      barcode,
      canonicalBarcode: canonicalizeBarcode(barcode),
    },
  });

  const binderDto = mapBinderRow(binder, new Map([[binderId, barcode]]));
  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "PRODUCT_BARCODE_ISSUED",
    entityType: "BINDER",
    entityId: binderId,
    newValue: { barcode },
    reason: reason.trim(),
  });

  return { binder: binderDto };
}

/** Set or clear a binder's per-batch hold-time limit override (minutes). */
export async function updateBinderHoldLimit(
  tx: Prisma.TransactionClient,
  binderId: string,
  holdLimitMinutes: number | null,
  actor: AuthUserDto,
  reason: string,
  expectedVersion?: number,
): Promise<{ binder: Binder }> {
  if (!reason || reason.trim().length < 5 || reason.trim().length > 2_000) {
    throw new BinderValidationError("VALIDATION_ERROR", "A reason of at least five characters is required.");
  }
  if (
    holdLimitMinutes !== null &&
    (!Number.isSafeInteger(holdLimitMinutes) || holdLimitMinutes < 1 || holdLimitMinutes > 525_600)
  ) {
    throw new BinderValidationError("INVALID_HOLD_LIMIT", "Hold limit must be a whole number of minutes between 1 and 525600 (1 year), or null for standard rules.");
  }

  const lockedRows = await tx.$queryRaw<Array<{ id: string; version: number; holdLimitMinutes: number | null }>>`
    SELECT "id", "version", "holdLimitMinutes" FROM "Binder" WHERE "id" = ${binderId} FOR UPDATE
  `;
  const current = lockedRows[0];
  if (!current) {
    throw new BinderValidationError("NOT_FOUND", `Binder with ID ${binderId} not found.`, 404);
  }
  if (expectedVersion !== undefined && current.version !== expectedVersion) {
    throw new BinderValidationError("VERSION_CONFLICT", "This batch record changed. Reload it and retry.", 409);
  }

  const updated = await tx.binder.update({
    where: { id: binderId },
    data: { holdLimitMinutes, version: { increment: 1 } },
  });

  const binderBarcode = await tx.barcodeAllocation.findUnique({
    where: { entityType_entityId: { entityType: "BINDER", entityId: binderId } },
    select: { barcode: true },
  });
  const binderDto = mapBinderRow(updated, new Map(binderBarcode ? [[binderId, binderBarcode.barcode]] : []));

  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "BINDER_HOLD_LIMIT_CHANGED",
    entityType: "BINDER",
    entityId: binderId,
    field: "holdLimitMinutes",
    oldValue: { holdLimitMinutes: current.holdLimitMinutes } as Prisma.InputJsonValue,
    newValue: { holdLimitMinutes } as Prisma.InputJsonValue,
    reason: reason.trim(),
  });

  return { binder: binderDto };
}

export async function issueTrayBarcodes(
  tx: Prisma.TransactionClient,
  binderId: string,
  trayCount: number,
  actor: AuthUserDto,
  reason: string,
  capacity?: number,
): Promise<{ binder: Binder; trays: ProductTray[] }> {
  if (!Number.isSafeInteger(trayCount) || trayCount < 1 || trayCount > MAX_TRAYS_PER_BATCH) {
    throw new BinderValidationError("INVALID_TRAY_COUNT", `Tray count must be a whole number between 1 and ${MAX_TRAYS_PER_BATCH}.`);
  }

  const binderRow = await tx.binder.findUnique({ where: { id: binderId } });
  if (!binderRow) throw new BinderValidationError("NOT_FOUND", `Binder with ID ${binderId} not found.`, 404);
  if (binderRow.locked) {
    throw new BinderValidationError("BINDER_LOCKED", "This product record is locked and cannot be assigned trays.");
  }

  const existingTrays = await tx.productTray.findMany({
    where: { binderId },
    select: { trayNumber: true },
    orderBy: { trayNumber: "desc" },
  });

  const maxTrayCount = binderRow.trayCount ?? capacity;
  if (!Number.isSafeInteger(maxTrayCount) || !maxTrayCount || maxTrayCount < 1 || maxTrayCount > MAX_TRAYS_PER_BATCH) {
    throw new BinderValidationError("INVALID_TRAY_CAPACITY", `Set a maximum tray capacity between 1 and ${MAX_TRAYS_PER_BATCH}.`);
  }
  if (binderRow.trayCount !== null && capacity !== undefined && capacity !== binderRow.trayCount) {
    throw new BinderValidationError("TRAY_CAPACITY_FIXED", "The maximum tray capacity is fixed after batch creation.");
  }
  if (existingTrays.length + trayCount > maxTrayCount) {
    throw new BinderValidationError(
      "TRAY_CAPACITY_EXCEEDED",
      `This batch has ${maxTrayCount - existingTrays.length} tray barcode slots remaining.`,
    );
  }

  const { stages } = await getWorkflowStages(tx);
  const currentStage = stages.find((s) => s.id === binderRow.stageId);
  if (!currentStage) {
    throw new BinderValidationError("WORKFLOW_NOT_CONFIGURED", "The batch current phase is not configured.");
  }

  const locationId = binderRow.locationId || binderRow.coldRoomId || binderRow.areaId;
  const location = locationId
    ? await tx.location.findUnique({ where: { id: locationId }, select: { id: true, name: true } })
    : null;

  const barcodes = await generateBarcodeBatch(tx, "TRAY", trayCount);
  const firstTrayNumber = (existingTrays[0]?.trayNumber ?? 0) + 1;
  const now = new Date();
  const creationDateOnly = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
  const trackingStartRemark =
    "Tray-level tracking started when tray labels were issued; earlier tray movement history is unavailable.";

  const issuedTrays: ProductTray[] = [];
  const trayBarcodeMap = new Map<string, string>();

  for (let index = 0; index < barcodes.length; index += 1) {
    const trayNumber = firstTrayNumber + index;
    const trayId = `${binderRow.id}-tray-${String(trayNumber).padStart(4, "0")}`;
    const barcode = barcodes[index];
    trayBarcodeMap.set(trayId, barcode);

    const createdTray = await tx.productTray.create({
      data: {
        id: trayId,
        binderId: binderRow.id,
        trayNumber,
        quantity: new Prisma.Decimal(0),
        creationDate: creationDateOnly,
        inspectionStatus: "UNINSPECTED",
        stageId: binderRow.stageId,
        locationId,
        equipmentId: binderRow.equipmentId,
        version: 1,
        locked: false,
      },
    });

    await tx.barcodeAllocation.create({
      data: {
        entityType: "TRAY",
        entityId: trayId,
        barcode,
        canonicalBarcode: barcode.toLowerCase(),
      },
    });

    await tx.movementEvent.create({
      data: {
        id: `${trayId}-stage-enter`,
        binderId: binderRow.id,
        trayId,
        type: "STAGE_ENTER",
        stageId: currentStage.id,
        toSnapshot: currentStage.name,
        locationId,
        locationName: location?.name ?? null,
        equipmentId: binderRow.equipmentId,
        remarks: trackingStartRemark,
        at: now,
        actorUserId: actor.userId,
      },
    });

    issuedTrays.push(mapTrayRow(createdTray, trayBarcodeMap));
  }

  const updatedBinder = await tx.binder.update({
    where: { id: binderId },
    data: { trayCount: maxTrayCount, version: { increment: 1 } },
  });

  const binderBarcodes = await getBarcodeMap(tx, "BINDER", [binderId]);
  const binderDto = mapBinderRow(updatedBinder, binderBarcodes);

  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "TRAY_BARCODES_ISSUED",
    entityType: "BINDER",
    entityId: binderId,
    newValue: { trayCount, barcodes } as unknown as Prisma.InputJsonValue,
    reason,
  });

  return { binder: binderDto, trays: issuedTrays };
}

export async function reissueLegacyTrayBarcodes(
  tx: Prisma.TransactionClient,
  binderId: string,
  actor: AuthUserDto,
  reason: string,
): Promise<{
  reissuedCount: number;
  labels: Array<{ trayId: string; oldBarcode: string; newBarcode: string }>;
  trays: ProductTray[];
}> {
  if (!reason || reason.trim().length < 5) {
    throw new BinderValidationError("VALIDATION_ERROR", "A reason of at least five characters is required.");
  }

  const binder = await tx.binder.findUnique({
    where: { id: binderId },
    select: { id: true },
  });
  if (!binder) throw new BinderValidationError("NOT_FOUND", `Binder with ID ${binderId} not found.`, 404);

  await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "Binder" WHERE "id" = ${binderId} FOR UPDATE
  `;
  const lockedTrays = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "ProductTray"
    WHERE "binderId" = ${binderId}
    ORDER BY "id"
    FOR UPDATE
  `;
  const trayIds = lockedTrays.map((tray) => tray.id);
  if (trayIds.length === 0) {
    throw new BinderValidationError("NO_TRAYS", "This batch has no issued trays.", 409);
  }

  const allocations = await tx.barcodeAllocation.findMany({
    where: { entityType: "TRAY", entityId: { in: trayIds } },
    select: { entityId: true, barcode: true },
    orderBy: { entityId: "asc" },
  });
  const legacyAllocations = allocations.filter((allocation) =>
    allocation.barcode.toUpperCase().startsWith("BND-"),
  );
  if (legacyAllocations.length === 0) {
    throw new BinderValidationError("NO_LEGACY_TRAY_BARCODES", "This batch has no legacy BND tray barcodes to reissue.", 409);
  }

  const barcodes = await generateBarcodeBatch(tx, "TRAY", legacyAllocations.length);
  const labels = legacyAllocations.map((allocation, index) => ({
    trayId: allocation.entityId,
    oldBarcode: allocation.barcode,
    newBarcode: barcodes[index],
  }));

  const allocationUpdates = Prisma.join(labels.map((label) => Prisma.sql`
    (${label.trayId}, ${label.newBarcode}, ${canonicalizeBarcode(label.newBarcode)})
  `));
  const updatedAllocationCount = await tx.$executeRaw`
    UPDATE "BarcodeAllocation" AS allocation
    SET "barcode" = changes."barcode",
        "canonicalBarcode" = changes."canonicalBarcode"
    FROM (VALUES ${allocationUpdates}) AS changes("entityId", "barcode", "canonicalBarcode")
    WHERE allocation."entityType" = 'TRAY'
      AND allocation."entityId" = changes."entityId"
  `;
  if (updatedAllocationCount !== labels.length) {
    throw new BinderValidationError("BARCODE_ALLOCATION_CHANGED", "One or more tray barcode allocations changed. Re-scan the batch and retry.", 409);
  }
  await tx.productTray.updateMany({
    where: { id: { in: labels.map((label) => label.trayId) } },
    data: { version: { increment: 1 } },
  });

  const updatedRows = await tx.productTray.findMany({
    where: { id: { in: trayIds } },
    orderBy: { id: "asc" },
  });
  const barcodeMap = await getBarcodeMap(tx, "TRAY", trayIds);
  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "TRAY_BARCODES_REISSUED",
    entityType: "BINDER",
    entityId: binderId,
    oldValue: labels.map(({ trayId, oldBarcode }) => ({ trayId, barcode: oldBarcode })) as unknown as Prisma.InputJsonValue,
    newValue: labels.map(({ trayId, newBarcode }) => ({ trayId, barcode: newBarcode })) as unknown as Prisma.InputJsonValue,
    reason: reason.trim(),
  });

  return {
    reissuedCount: labels.length,
    labels,
    trays: updatedRows.map((tray) => mapTrayRow(tray, barcodeMap)),
  };
}

export async function updateTrayStorage(
  tx: Prisma.TransactionClient,
  trayId: string,
  updates: Pick<ProductTray, "quantity" | "creationDate" | "expirationDate" | "inspectionStatus" | "crateId">,
  actor: AuthUserDto,
  reason: string,
): Promise<{ tray: ProductTray }> {
  if (!Number.isSafeInteger(updates.quantity) || (updates.quantity ?? -1) < 0) {
    throw new BinderValidationError("INVALID_QUANTITY", "Tray quantity must be a whole number greater than or equal to zero.");
  }
  if (!updates.creationDate || !validDateOnly(updates.creationDate)) {
    throw new BinderValidationError("INVALID_DATE", "A valid tray creation date is required.");
  }
  if (updates.expirationDate && !validDateOnly(updates.expirationDate)) {
    throw new BinderValidationError("INVALID_DATE", "Enter a valid expiration date.");
  }
  if (updates.expirationDate && updates.expirationDate < updates.creationDate) {
    throw new BinderValidationError("INVALID_DATE", "Expiration date cannot be before the tray creation date.");
  }
  if (
    updates.inspectionStatus !== "INSPECTED" &&
    updates.inspectionStatus !== "UNINSPECTED" &&
    updates.inspectionStatus !== "PARTIALLY_INSPECTED"
  ) {
    throw new BinderValidationError("INVALID_INSPECTION_STATUS", "Select a valid inspection status.");
  }

  const currentTray = await tx.productTray.findUnique({ where: { id: trayId } });
  if (!currentTray) throw new BinderValidationError("NOT_FOUND", "Tray not found.", 404);

  const binder = await tx.binder.findUnique({
    where: { id: currentTray.binderId },
    select: { id: true, productCode: true, productName: true, strength: true },
  });

  if (updates.crateId && updates.crateId !== currentTray.palletId) {
    const pallet = await tx.pallet.findUnique({ where: { id: updates.crateId }, select: { id: true, active: true } });
    if (!pallet?.active) throw new BinderValidationError("INVALID_CRATE", "Select an active crate.");

    const existingCrateTrays = await tx.productTray.findMany({
      where: { palletId: updates.crateId, id: { not: trayId } },
      select: { binder: { select: { productCode: true, productName: true, strength: true } } },
    });
    const keys = [
      ...existingCrateTrays.map((t) => getProductIdentityKey(t.binder)),
      getProductIdentityKey(binder ?? undefined),
    ];
    if (keys.some((k) => !k)) {
      throw new BinderValidationError("TRAY_PRODUCT_NOT_FOUND", "A tray's product could not be verified.");
    }
    if (new Set(keys).size > 1) {
      throw new BinderValidationError("MIXED_PRODUCT_CRATE", "A pallet can contain trays from only one product.");
    }
  }

  const updated = await tx.productTray.update({
    where: { id: trayId },
    data: {
      quantity: new Prisma.Decimal(updates.quantity!),
      creationDate: new Date(`${updates.creationDate}T00:00:00.000Z`),
      expirationDate: updates.expirationDate ? new Date(`${updates.expirationDate}T00:00:00.000Z`) : null,
      inspectionStatus: updates.inspectionStatus,
      palletId: updates.crateId ?? null,
      version: { increment: 1 },
    },
  });

  const trayBarcodes = await getBarcodeMap(tx, "TRAY", [trayId]);
  const dto = mapTrayRow(updated, trayBarcodes);

  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "TRAY_DETAILS_UPDATED",
    entityType: "TRAY",
    entityId: trayId,
    oldValue: mapTrayRow(currentTray, trayBarcodes) as unknown as Prisma.InputJsonValue,
    newValue: dto as unknown as Prisma.InputJsonValue,
    reason,
  });

  return { tray: dto };
}

export async function moveTrayStage(
  tx: Prisma.TransactionClient,
  trayId: string,
  input: {
    nextStageId: string;
    actingRole: Role;
    expectedVersion: number;
    remarks: string;
    locationId: string;
    equipmentId?: string;
    rackId?: string;
    confirmedCrateId?: string;
    dilutionVialCount?: number;
    inspectedVialCount?: number;
    uninspectedVialCount?: number;
  },
  actor: AuthUserDto,
): Promise<{ tray: ProductTray; durationMs: number }> {
  const reason = input.remarks.trim();
  if (reason.length < 5) {
    throw new BinderValidationError("VALIDATION_ERROR", "Movement remarks must contain at least five characters.");
  }
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {
    throw new BinderValidationError("INVALID_VERSION", "A valid tray version is required.");
  }
  if (!["ADMIN", "INITIATOR"].includes(input.actingRole) || !actor.roles.includes(input.actingRole)) {
    throw new BinderValidationError("FORBIDDEN", "Only an authorized Admin or Initiator can move trays.", 403);
  }

  const trayRef = await tx.productTray.findUnique({
    where: { id: trayId },
    select: { binderId: true },
  });
  if (!trayRef) throw new BinderValidationError("NOT_FOUND", `Tray ${trayId} was not found.`, 404);

  await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "Binder" WHERE "id" = ${trayRef.binderId} FOR UPDATE
  `;
  const lockedTray = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "ProductTray" WHERE "id" = ${trayId} FOR UPDATE
  `;
  if (lockedTray.length === 0) throw new BinderValidationError("NOT_FOUND", `Tray ${trayId} was not found.`, 404);

  const tray = await tx.productTray.findUnique({ where: { id: trayId } });
  const binder = await tx.binder.findUnique({ where: { id: trayRef.binderId } });
  if (!tray || !binder) throw new BinderValidationError("NOT_FOUND", `Tray ${trayId} was not found.`, 404);
  if (tray.version !== input.expectedVersion) {
    throw new BinderValidationError("STALE_TRAY", "This tray changed after it was scanned. Scan it again before moving.", 409);
  }
  if (binder.locked || tray.locked) {
    throw new BinderValidationError("BINDER_LOCKED", "This batch or tray is locked and cannot be moved.", 409);
  }
  if (tray.palletId && input.confirmedCrateId !== tray.palletId) {
    throw new BinderValidationError(
      "CRATE_REMOVAL_CONFIRMATION_REQUIRED",
      "Confirm removal of this tray from its current crate before moving it to another phase.",
      409,
    );
  }
  if (!tray.palletId && input.confirmedCrateId) {
    throw new BinderValidationError("CRATE_STATE_CHANGED", "The tray's crate assignment changed. Scan it again before moving.", 409);
  }

  const workflow = await getWorkflowStages(tx);
  const currentStage = workflow.stages.find((stage) => stage.id === tray.stageId);
  const nextStage = workflow.stages.find((stage) => stage.id === input.nextStageId);
  const corridorInvolved = currentStage?.kind === "CORRIDOR" || nextStage?.kind === "CORRIDOR";
  const transitionAllowed = corridorInvolved
    ? Boolean(
        currentStage
        && nextStage
        && currentStage.id !== nextStage.id
        && !(currentStage.kind === "CORRIDOR" && nextStage.kind === "CORRIDOR"),
      )
    : Boolean(currentStage && nextStage && currentStage.nextStageIds.includes(input.nextStageId));
  if (!currentStage || !nextStage || !transitionAllowed) {
    throw new BinderValidationError("INVALID_TRANSITION", "That tray phase transition is not configured.");
  }
  if (input.actingRole === "INITIATOR" && !nextStage.allowedRoles.includes("INITIATOR")) {
    throw new BinderValidationError("FORBIDDEN", "Initiators are not authorized for the selected destination phase.", 403);
  }

  const location = await tx.location.findFirst({
    where: { id: input.locationId, active: true },
    select: { id: true, name: true, code: true },
  });
  if (!location) throw new BinderValidationError("INVALID_LOCATION", "Select an active movement location.");
  const isColdRoom = location.code.toUpperCase().startsWith("CR-");
  let equipment: { id: string; code: string } | null = null;
  let rack: { id: string; code: string } | null = null;
  if (isColdRoom) {
    if (!input.rackId) {
      throw new BinderValidationError("RACK_REQUIRED", "Select a rack assigned to the selected cold room.");
    }
    rack = await tx.rack.findFirst({
      where: { id: input.rackId, coldRoomId: location.id, active: true },
      select: { id: true, code: true },
    });
    if (!rack) {
      throw new BinderValidationError("INVALID_RACK", "Select an active rack assigned to the selected cold room.");
    }
    if (input.equipmentId) {
      throw new BinderValidationError("INVALID_EQUIPMENT", "Cold-room movements use a rack ID, not an equipment ID.");
    }
  } else {
    if (input.rackId) {
      throw new BinderValidationError("INVALID_RACK", "Rack IDs can only be used with CR- cold-room locations.");
    }
    if (input.equipmentId) {
      equipment = await tx.equipment.findFirst({
        where: { id: input.equipmentId, locationId: input.locationId, active: true },
        select: { id: true, code: true },
      });
      if (!equipment) {
        throw new BinderValidationError("INVALID_EQUIPMENT", "Select active equipment assigned to the movement location.");
      }
    }
  }

  const oldLocation = tray.locationId
    ? await tx.location.findUnique({
        where: { id: tray.locationId },
        select: { id: true, name: true, code: true },
      })
    : null;
  const oldCrate = tray.palletId
    ? await tx.pallet.findUnique({ where: { id: tray.palletId }, select: { code: true } })
    : null;
  const removedFromCrate = tray.palletId ? oldCrate?.code || tray.palletId : undefined;

  const lastStageEntry = await tx.movementEvent.findFirst({
    where: { trayId, type: "STAGE_ENTER", stageId: currentStage.id },
    orderBy: [{ at: "desc" }, { id: "desc" }],
    select: { at: true },
  });
  const lastMovement = await tx.movementEvent.findFirst({
    where: { trayId },
    orderBy: [{ at: "desc" }, { id: "desc" }],
    select: { at: true },
  });
  const nowMs = Date.now();
  const at = new Date(Math.max(nowMs, (lastMovement?.at.getTime() ?? nowMs - 1) + 1));
  const startedAt = lastStageEntry?.at.getTime() ?? tray.updatedAt.getTime();
  const durationMs = Math.max(0, at.getTime() - startedAt);
  const remarks = removedFromCrate
    ? `${reason} · Removed from crate ${removedFromCrate} during phase movement.`
    : reason;

  const wasInColdRoom = oldLocation?.code.toUpperCase().startsWith("CR-") ?? false;
  const leavesColdRoom = wasInColdRoom && !isColdRoom;
  const returnsToColdRoom = !wasInColdRoom && isColdRoom;
  const activeExcursions = leavesColdRoom || returnsToColdRoom
    ? await tx.coldRoomExcursion.findMany({
        where: { trayId, endedAt: null },
        orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        select: { id: true, startEventId: true, startedAt: true },
        take: 2,
      })
    : [];
  if (activeExcursions.length > 1) {
    throw new BinderValidationError("EXCURSION_HISTORY_INCONSISTENT", "This tray has multiple open cold-room excursions. Resolve its history before moving it.", 409);
  }
  const activeExcursion = activeExcursions[0] ?? null;
  const lastBoundaryEvent = leavesColdRoom || returnsToColdRoom
    ? await tx.movementEvent.findFirst({
        where: { trayId, type: { in: ["UNLOAD", "LOAD"] } },
        orderBy: [{ at: "desc" }, { id: "desc" }],
        select: { id: true, type: true, at: true },
      })
    : null;
  if (activeExcursion && lastBoundaryEvent?.type !== "UNLOAD") {
    throw new BinderValidationError("EXCURSION_HISTORY_INCONSISTENT", "The tray's open cold-room excursion does not match its movement history.", 409);
  }
  if (leavesColdRoom && (activeExcursion || lastBoundaryEvent?.type === "UNLOAD")) {
    throw new BinderValidationError("EXCURSION_ALREADY_OPEN", "This tray already has an open cold-room excursion.", 409);
  }

  const closesExcursion = returnsToColdRoom
    && Boolean(activeExcursion || lastBoundaryEvent?.type === "UNLOAD");
  let returnVialCounts: { inspected: number; uninspected: number; dilution?: number } | null = null;
  if (closesExcursion) {
    const { dilutionVialCount, inspectedVialCount, uninspectedVialCount } = input;
    const isCount = (value: number | undefined) =>
      value === undefined || (Number.isSafeInteger(value) && value >= 0);
    if (
      !isCount(dilutionVialCount)
      || !isCount(inspectedVialCount)
      || !isCount(uninspectedVialCount)
      || inspectedVialCount === undefined
      || uninspectedVialCount === undefined
    ) {
      throw new BinderValidationError(
        "VIAL_COUNTS_REQUIRED",
        "Record the inspected and uninspected vial counts returning to the cold room.",
      );
    }
    if ((dilutionVialCount ?? 0) > 0 && tray.inspectionStatus !== "INSPECTED") {
      throw new BinderValidationError(
        "DILUTION_REQUIRES_INSPECTION",
        "All vials in the tray must be inspected before vials can be taken for dilution.",
        409,
      );
    }
    returnVialCounts = {
      inspected: inspectedVialCount,
      uninspected: uninspectedVialCount,
      ...(dilutionVialCount !== undefined ? { dilution: dilutionVialCount } : {}),
    };
  }

  const unloadVialSnapshots =
    tray.quantity !== null
    && tray.inspectedVialCount !== null
    && tray.uninspectedVialCount !== null
    && tray.inspectedVialCount + tray.uninspectedVialCount === Number(tray.quantity)
      ? {
          quantitySnapshot: tray.quantity,
          inspectedVialCountSnapshot: tray.inspectedVialCount,
          uninspectedVialCountSnapshot: tray.uninspectedVialCount,
          inspectionStatusSnapshot: deriveInspectionStatus(
            tray.inspectedVialCount,
            tray.uninspectedVialCount,
          ),
        }
      : {};

  const unloadEventId = leavesColdRoom ? randomUUID() : undefined;
  const loadEventId = returnsToColdRoom ? randomUUID() : undefined;
  const unloadEvent = unloadEventId
    ? {
        id: unloadEventId,
        binderId: binder.id,
        trayId,
        type: MovementEventType.UNLOAD,
        stageId: currentStage.id,
        fromSnapshot: oldLocation?.name ?? null,
        toSnapshot: location.name,
        locationId: oldLocation?.id ?? null,
        locationName: oldLocation?.name ?? null,
        equipmentId: tray.equipmentId,
        rackId: tray.rackId,
        remarks,
        at,
        actorUserId: actor.userId,
        ...unloadVialSnapshots,
      }
    : undefined;
  const loadEvent = loadEventId
    ? {
        id: loadEventId,
        binderId: binder.id,
        trayId,
        type: MovementEventType.LOAD,
        stageId: nextStage.id,
        fromSnapshot: oldLocation?.name ?? null,
        toSnapshot: location.name,
        locationId: location.id,
        locationName: location.name,
        equipmentId: equipment?.id ?? null,
        rackId: rack?.id ?? null,
        remarks,
        at,
        actorUserId: actor.userId,
        ...(returnVialCounts
          ? {
              dilutionVialCount: returnVialCounts.dilution ?? null,
              quantitySnapshot: new Prisma.Decimal(returnVialCounts.inspected + returnVialCounts.uninspected),
              inspectedVialCountSnapshot: returnVialCounts.inspected,
              uninspectedVialCountSnapshot: returnVialCounts.uninspected,
              inspectionStatusSnapshot: deriveInspectionStatus(
                returnVialCounts.inspected,
                returnVialCounts.uninspected,
              ),
            }
          : {}),
      }
    : undefined;

  const exitEvent = {
    id: randomUUID(),
    binderId: binder.id,
    trayId,
    type: MovementEventType.STAGE_EXIT,
    stageId: currentStage.id,
    fromSnapshot: currentStage.name,
    toSnapshot: nextStage.name,
    locationId: oldLocation?.id ?? null,
    locationName: oldLocation?.name ?? null,
    equipmentId: tray.equipmentId,
    rackId: tray.rackId,
    remarks,
    at,
    actorUserId: actor.userId,
    durationMs: BigInt(durationMs),
  };
  const enterEvent = {
    id: randomUUID(),
    binderId: binder.id,
    trayId,
    type: MovementEventType.STAGE_ENTER,
    stageId: nextStage.id,
    fromSnapshot: currentStage.name,
    toSnapshot: nextStage.name,
    locationId: location.id,
    locationName: location.name,
    equipmentId: equipment?.id ?? null,
    rackId: rack?.id ?? null,
    remarks,
    at,
    actorUserId: actor.userId,
  };

  const updated = await tx.productTray.updateMany({
    where: { id: trayId, version: input.expectedVersion },
    data: {
      stageId: nextStage.id,
      locationId: location.id,
      equipmentId: equipment?.id ?? null,
      rackId: rack?.id ?? null,
      palletId: null,
      version: { increment: 1 },
    },
  });
  if (updated.count !== 1) {
    throw new BinderValidationError("STALE_TRAY", "This tray changed after it was scanned. Scan it again before moving.", 409);
  }

  const newEvents = [unloadEvent, exitEvent, enterEvent, loadEvent].filter(
    (event): event is NonNullable<typeof event> => Boolean(event),
  );
  await tx.movementEvent.createMany({ data: newEvents });

  if (unloadEvent) {
    await tx.coldRoomExcursion.create({
      data: {
        id: randomUUID(),
        trayId,
        startEventId: unloadEvent.id,
        startedAt: at,
      },
    });
  }
  if (loadEvent) {
    if (activeExcursion) {
      const closed = await tx.coldRoomExcursion.updateMany({
        where: { id: activeExcursion.id, endedAt: null },
        data: { endEventId: loadEvent.id, endedAt: at },
      });
      if (closed.count !== 1) {
        throw new BinderValidationError("EXCURSION_CHANGED", "The tray's cold-room excursion changed. Scan it again.", 409);
      }
    } else if (lastBoundaryEvent?.type === "UNLOAD") {
      await tx.coldRoomExcursion.create({
        data: {
          id: randomUUID(),
          trayId,
          startEventId: lastBoundaryEvent.id,
          endEventId: loadEvent.id,
          startedAt: lastBoundaryEvent.at,
          endedAt: at,
        },
      });
    }
  }

  const updatedTray = await tx.productTray.findUnique({ where: { id: trayId } });
  if (!updatedTray) throw new BinderValidationError("NOT_FOUND", `Tray ${trayId} was not found.`, 404);
  const barcodeMap = await getBarcodeMap(tx, "TRAY", [trayId]);
  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "TRAY_STAGE_MOVED",
    entityType: "TRAY",
    entityId: trayId,
    oldValue: {
      version: tray.version,
      stageId: currentStage.id,
      locationId: tray.locationId,
      equipmentId: tray.equipmentId,
      rackId: tray.rackId,
      crateId: tray.palletId,
    } as unknown as Prisma.InputJsonValue,
    newValue: {
      version: updatedTray.version,
      stageId: nextStage.id,
      locationId: location.id,
      equipmentId: equipment?.id ?? null,
      rackId: rack?.id ?? null,
      crateId: null,
      removedFromCrate,
      durationMs,
    } as unknown as Prisma.InputJsonValue,
    reason,
  });

  return { tray: mapTrayRow(updatedTray, barcodeMap), durationMs };
}

export async function moveStorageCrate(
  tx: Prisma.TransactionClient,
  crateId: string,
  destination: { rowId?: string; locationId?: string },
  actor: AuthUserDto,
  reason: string,
): Promise<{ crate: StorageCrate }> {
  const crate = await tx.pallet.findUnique({ where: { id: crateId } });
  if (!crate?.active) throw new BinderValidationError("NOT_FOUND", "Active crate not found.", 404);

  const containedTrays = await tx.productTray.findMany({ where: { palletId: crateId } });
  if (containedTrays.length === 0) {
    throw new BinderValidationError("EMPTY_CRATE", "Add at least one tray to this crate before moving it.");
  }
  if (Boolean(destination.rowId) === Boolean(destination.locationId)) {
    throw new BinderValidationError("INVALID_DESTINATION", "Select one rack row or one location as the crate destination.");
  }

  let targetRow: { id: string; rackId: string; rowNumber: number } | null = null;
  let targetRack: { id: string; code: string; coldRoomId: string } | null = null;
  let targetLocation: { id: string; name: string; type: string } | null = null;

  if (destination.rowId) {
    targetRow = await tx.rackRow.findFirst({
      where: { id: destination.rowId, active: true },
      select: { id: true, rackId: true, rowNumber: true },
    });
    if (!targetRow) throw new BinderValidationError("INVALID_ROW", "Select an active rack row.");
    targetRack = await tx.rack.findFirst({
      where: { id: targetRow.rackId, active: true },
      select: { id: true, code: true, coldRoomId: true },
    });
    if (!targetRack) throw new BinderValidationError("INVALID_ROW", "The selected row must belong to an active rack.");
    targetLocation = await tx.location.findFirst({
      where: { id: targetRack.coldRoomId, active: true },
      select: { id: true, name: true, type: true },
    });
    if (!targetLocation) throw new BinderValidationError("INVALID_ROW", "The selected rack must belong to an active cold room.");
  } else if (destination.locationId) {
    targetLocation = await tx.location.findFirst({
      where: { id: destination.locationId, active: true },
      select: { id: true, name: true, type: true },
    });
    if (!targetLocation) throw new BinderValidationError("INVALID_LOCATION", "Select an active location.");
  }

  if ((targetRow?.id ?? null) === crate.rowId && (targetLocation?.id ?? null) === crate.locationId) {
    throw new BinderValidationError("UNCHANGED_LOCATION", "Select a different crate destination.");
  }

  const oldRow = crate.rowId
    ? await tx.rackRow.findUnique({ where: { id: crate.rowId }, select: { rackId: true, rowNumber: true } })
    : null;
  const oldRack = oldRow
    ? await tx.rack.findUnique({ where: { id: oldRow.rackId }, select: { code: true, coldRoomId: true } })
    : null;
  const oldLocId = oldRack?.coldRoomId || crate.locationId;
  const oldLoc = oldLocId
    ? await tx.location.findUnique({ where: { id: oldLocId }, select: { name: true } })
    : null;

  const oldPosition = oldRow && oldRack
    ? `${oldLoc?.name || "Cold Room"} / ${oldRack.code} / Row ${oldRow.rowNumber}`
    : oldLoc?.name || "Unplaced";
  const newPosition = targetRow && targetRack
    ? `${targetLocation?.name || "Cold Room"} / ${targetRack.code} / Row ${targetRow.rowNumber}`
    : targetLocation?.name || "Unplaced";

  const updatedCrate = await tx.pallet.update({
    where: { id: crateId },
    data: {
      rowId: targetRow?.id ?? null,
      locationId: targetLocation?.id ?? null,
    },
  });

  const now = new Date();
  for (const tray of containedTrays) {
    await tx.productTray.update({
      where: { id: tray.id },
      data: {
        locationId: targetLocation?.id ?? null,
        equipmentId: null,
        version: { increment: 1 },
      },
    });
    await tx.movementEvent.create({
      data: {
        id: `${tray.id}-crate-transfer-${randomUUID().slice(0, 8)}`,
        binderId: tray.binderId,
        trayId: tray.id,
        type: "TRANSFER",
        stageId: tray.stageId,
        fromSnapshot: oldPosition,
        toSnapshot: newPosition,
        locationId: targetLocation?.id ?? null,
        locationName: targetLocation?.name ?? null,
        remarks: reason,
        at: now,
        actorUserId: actor.userId,
      },
    });
  }

  const barcodes = await getBarcodeMap(tx, "PALLET", [crateId]);
  const crateDto: StorageCrate = {
    id: updatedCrate.id,
    code: updatedCrate.code,
    barcode: barcodes.get(updatedCrate.id) ?? updatedCrate.code,
    ...(updatedCrate.rowId ? { rowId: updatedCrate.rowId } : {}),
    ...(updatedCrate.locationId ? { locationId: updatedCrate.locationId } : {}),
    active: updatedCrate.active,
  };

  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "STORAGE_CRATE_MOVED",
    entityType: "CRATE",
    entityId: crateId,
    oldValue: oldPosition,
    newValue: newPosition,
    reason,
  });

  return { crate: crateDto };
}

export async function updateStorageCrateContents(
  tx: Prisma.TransactionClient,
  crateId: string,
  changes: { addTrayIds: string[]; removeTrayIds: string[] },
  actor: AuthUserDto,
  reason: string,
): Promise<{ added: ProductTray[]; removed: ProductTray[] }> {
  const addIds = new Set(changes.addTrayIds);
  const removeIds = new Set(changes.removeTrayIds);
  if (addIds.size !== changes.addTrayIds.length || removeIds.size !== changes.removeTrayIds.length) {
    throw new BinderValidationError("DUPLICATE_TRAY", "A tray can only be listed once in a crate update.");
  }
  if (addIds.size === 0 && removeIds.size === 0) {
    throw new BinderValidationError("EMPTY_CRATE_UPDATE", "Scan trays to add or select trays to remove before submitting.");
  }
  if (changes.addTrayIds.some((id) => removeIds.has(id))) {
    throw new BinderValidationError("CONFLICTING_CRATE_UPDATE", "The same tray cannot be added and removed in one update.");
  }

  const crate = await tx.pallet.findUnique({ where: { id: crateId } });
  if (!crate?.active) throw new BinderValidationError("NOT_FOUND", "Active crate not found.", 404);

  const targetTrayIds = [...changes.addTrayIds, ...changes.removeTrayIds];
  const targetTrays = await tx.productTray.findMany({
    where: { id: { in: targetTrayIds } },
    include: { binder: { select: { productCode: true, productName: true, strength: true } } },
  });
  if (targetTrays.length !== targetTrayIds.length) {
    throw new BinderValidationError("TRAY_NOT_FOUND", "One or more selected tray barcodes are not registered.");
  }

  const trayMap = new Map(targetTrays.map((t) => [t.id, t]));
  for (const id of changes.addTrayIds) {
    if (trayMap.get(id)?.palletId === crateId) {
      throw new BinderValidationError("TRAY_ALREADY_IN_CRATE", "A selected tray is already in this crate.");
    }
  }
  for (const id of changes.removeTrayIds) {
    if (trayMap.get(id)?.palletId !== crateId) {
      throw new BinderValidationError("TRAY_NOT_IN_CRATE", "A selected tray is no longer in this crate.");
    }
  }

  const existingInCrate = await tx.productTray.findMany({
    where: { palletId: crateId, id: { notIn: changes.removeTrayIds } },
    include: { binder: { select: { productCode: true, productName: true, strength: true } } },
  });
  const finalTrays = [...existingInCrate, ...changes.addTrayIds.map((id) => trayMap.get(id)!)];
  const productKeys = finalTrays.map((t) => getProductIdentityKey(t.binder));
  if (productKeys.some((k) => !k)) {
    throw new BinderValidationError("TRAY_PRODUCT_NOT_FOUND", "A tray's product could not be verified.");
  }
  if (new Set(productKeys).size > 1) {
    throw new BinderValidationError("MIXED_PRODUCT_CRATE", "A pallet can contain trays from only one product.");
  }

  const crateLoc = crate.locationId
    ? await tx.location.findFirst({ where: { id: crate.locationId, active: true }, select: { id: true, name: true } })
    : null;
  const crateLocName = crateLoc?.name || "Unplaced";
  const now = new Date();
  const added: ProductTray[] = [];
  const removed: ProductTray[] = [];
  const trayBarcodes = await getBarcodeMap(tx, "TRAY", targetTrayIds);

  for (const tray of targetTrays) {
    const adding = addIds.has(tray.id);
    const updated = await tx.productTray.update({
      where: { id: tray.id },
      data: {
        palletId: adding ? crate.id : null,
        locationId: crateLoc?.id ?? null,
        equipmentId: null,
        version: { increment: 1 },
      },
    });
    await tx.movementEvent.create({
      data: {
        id: `${tray.id}-crate-content-${randomUUID().slice(0, 8)}`,
        binderId: tray.binderId,
        trayId: tray.id,
        type: "TRANSFER",
        stageId: tray.stageId,
        fromSnapshot: adding ? "Uncrated" : `Crate ${crate.code}`,
        toSnapshot: adding ? `Crate ${crate.code} · ${crateLocName}` : `Uncrated · ${crateLocName}`,
        locationId: crateLoc?.id ?? null,
        locationName: crateLoc?.name ?? null,
        remarks: reason,
        at: now,
        actorUserId: actor.userId,
      },
    });
    const dto = mapTrayRow(updated, trayBarcodes);
    if (adding) added.push(dto);
    else removed.push(dto);
  }

  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "STORAGE_CRATE_CONTENTS_UPDATED",
    entityType: "CRATE",
    entityId: crateId,
    newValue: { addTrayIds: changes.addTrayIds, removeTrayIds: changes.removeTrayIds } as unknown as Prisma.InputJsonValue,
    reason,
  });

  return { added, removed };
}
