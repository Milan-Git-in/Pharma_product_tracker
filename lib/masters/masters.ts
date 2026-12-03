import { randomUUID } from "node:crypto";
import {
  BarcodeEntity,
  BarcodeFormatEntity,
  BarcodeSegmentType,
  BarcodeSymbology,
  LocationType,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { appendAuthAudit } from "../auth/audit";
import type { AuthUserDto } from "../auth/user";
import type {
  BarcodeFormat,
  BarcodeSegment,
  Binder,
  Department,
  Location,
  Pallet,
  ProductTray,
  Rack,
  RackRow,
  StorageCrate,
} from "../../src/domain/types";
import { generateUniqueBarcodeBatch } from "../../src/domain/barcode";
import { SEED_BARCODE_FORMATS } from "../../src/config/seed";

type DbClient = PrismaClient | Prisma.TransactionClient;

const MAX_MASTER_ROWS = 5_000;
const MAX_HIERARCHY_ROWS = 10_000;

export type MasterEntityType = "departments" | "locations" | "racks" | "pallets";

export class MasterValidationError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
    this.name = "MasterValidationError";
  }
}

export function canonicalizeBarcode(value: string): string {
  return value.trim().toLowerCase();
}

function makeEntityId(prefix: string, code: string): string {
  const slug = code.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${prefix}-${slug || randomUUID().slice(0, 8)}`;
}

async function getAllocationMap(
  db: DbClient,
  entityTypes: BarcodeEntity[],
): Promise<Map<string, string>> {
  const rows = await db.barcodeAllocation.findMany({
    where: { entityType: { in: entityTypes } },
    select: { entityType: true, entityId: true, barcode: true },
    take: MAX_HIERARCHY_ROWS,
  });
  const map = new Map<string, string>();
  for (const row of rows) {
    map.set(`${row.entityType}:${row.entityId}`, row.barcode);
  }
  return map;
}

async function ensureBarcodeFormatsInTx(tx: Prisma.TransactionClient): Promise<void> {
  for (const fmt of SEED_BARCODE_FORMATS) {
    const id = `fmt-${fmt.entity.toLowerCase()}`;
    await tx.barcodeFormat.upsert({
      where: { entity: fmt.entity as BarcodeFormatEntity },
      create: {
        id,
        entity: fmt.entity as BarcodeFormatEntity,
        symbology: fmt.symbology as BarcodeSymbology,
        separator: fmt.separator,
        seqStart: fmt.seqStart,
        checkDigit: fmt.checkDigit,
        segments: {
          create: fmt.segments.map((seg, order) => ({
            order,
            type: seg.type as BarcodeSegmentType,
            value: seg.value ?? null,
            pad: seg.pad ?? null,
          })),
        },
      },
      update: {},
    });
  }
}

export async function getBarcodeFormats(db: DbClient): Promise<BarcodeFormat[]> {
  const rows = await db.barcodeFormat.findMany({
    include: {
      segments: {
        orderBy: { order: "asc" },
      },
    },
    orderBy: { entity: "asc" },
  });

  if (rows.length === 0) {
    return SEED_BARCODE_FORMATS;
  }

  return rows.map((row) => ({
    entity: row.entity,
    symbology: row.symbology,
    separator: row.separator,
    seqStart: row.seqStart,
    checkDigit: row.checkDigit,
    segments: row.segments.map((seg): BarcodeSegment => ({
      type: seg.type,
      ...(seg.value !== null ? { value: seg.value } : {}),
      ...(seg.pad !== null ? { pad: seg.pad } : {}),
    })),
  }));
}

export async function updateBarcodeFormats(
  tx: Prisma.TransactionClient,
  formats: BarcodeFormat[],
  actor: AuthUserDto,
  reason: string,
): Promise<{ formats: BarcodeFormat[] }> {
  await ensureBarcodeFormatsInTx(tx);
  const oldFormats = await getBarcodeFormats(tx);

  for (const fmt of formats) {
    const entity = fmt.entity as BarcodeFormatEntity;
    const id = `fmt-${entity.toLowerCase()}`;
    await tx.barcodeFormat.upsert({
      where: { entity },
      create: {
        id,
        entity,
        symbology: fmt.symbology as BarcodeSymbology,
        separator: fmt.separator ?? "-",
        seqStart: Number.isSafeInteger(fmt.seqStart) && fmt.seqStart >= 1 ? fmt.seqStart : 1,
        checkDigit: Boolean(fmt.checkDigit),
      },
      update: {
        symbology: fmt.symbology as BarcodeSymbology,
        separator: fmt.separator ?? "-",
        seqStart: Number.isSafeInteger(fmt.seqStart) && fmt.seqStart >= 1 ? fmt.seqStart : 1,
        checkDigit: Boolean(fmt.checkDigit),
      },
    });

    await tx.barcodeFormatSegment.deleteMany({ where: { formatId: id } });
    if (fmt.segments.length > 0) {
      await tx.barcodeFormatSegment.createMany({
        data: fmt.segments.map((seg, order) => ({
          formatId: id,
          order,
          type: seg.type as BarcodeSegmentType,
          value: seg.value ?? null,
          pad: seg.pad ?? null,
        })),
      });
    }
  }

  const saved = await getBarcodeFormats(tx);
  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "BARCODE_CONFIG",
    entityType: "CONFIG",
    entityId: "BARCODE_FORMATS",
    oldValue: oldFormats as unknown as Prisma.InputJsonValue,
    newValue: saved as unknown as Prisma.InputJsonValue,
    reason,
  });

  return { formats: saved };
}

async function allocateGeneratedBarcodes(
  tx: Prisma.TransactionClient,
  entity: "RACK" | "PALLET" | "BINDER" | "TRAY",
  count: number,
  context?: { locationCode?: string; deptCode?: string },
): Promise<string[]> {
  await ensureBarcodeFormatsInTx(tx);
  const formats = await getBarcodeFormats(tx);
  const format =
    formats.find((f) => f.entity === entity) ||
    SEED_BARCODE_FORMATS.find((f) => f.entity === entity) ||
    SEED_BARCODE_FORMATS[0];

  const formatId = `fmt-${entity.toLowerCase()}`;
  const scopeKey = context?.locationCode ? canonicalizeBarcode(context.locationCode) : "";

  const existingAllocations = await tx.barcodeAllocation.findMany({
    select: { barcode: true },
    take: MAX_HIERARCHY_ROWS,
  });
  const existingCodes = new Set(existingAllocations.map((a) => a.barcode));

  const counter = await tx.barcodeCounter.upsert({
    where: { formatId_scopeKey: { formatId, scopeKey } },
    create: { formatId, scopeKey, nextValue: BigInt(Math.max(1, format.seqStart || 1)) },
    update: {},
    select: { nextValue: true },
  });

  const startSeq = Number(counter.nextValue);
  const { barcodes, finalSeq } = generateUniqueBarcodeBatch(
    format,
    count,
    startSeq,
    existingCodes,
    context,
  );

  await tx.barcodeCounter.update({
    where: { formatId_scopeKey: { formatId, scopeKey } },
    data: { nextValue: BigInt(finalSeq) },
  });

  return barcodes;
}

export async function generateBarcodes(
  tx: Prisma.TransactionClient,
  entity: "RACK" | "PALLET" | "BINDER" | "TRAY",
  count: number,
  context: { locationCode?: string; deptCode?: string } | undefined,
  actor?: AuthUserDto,
  reason?: string,
): Promise<{ barcodes: string[]; entity: string }> {
  if (!Number.isSafeInteger(count) || count < 1 || count > 500) {
    throw new MasterValidationError("INVALID_COUNT", "Batch count must be between 1 and 500.");
  }

  const barcodes = await allocateGeneratedBarcodes(tx, entity, count, context);

  if (actor && reason && reason.trim().length >= 5) {
    await appendAuthAudit(tx, {
      actorUserId: actor.userId,
      actorFullName: actor.fullName,
      action: "BARCODE_GENERATION",
      entityType: entity,
      entityId: barcodes[0] || "BATCH",
      reason: reason.trim(),
      newValue: { count, barcodes },
    });
  }

  return { barcodes, entity };
}

export async function getMastersDirectory(db: DbClient): Promise<{
  departments: Department[];
  locations: Location[];
  racks: Rack[];
  pallets: Pallet[];
}> {
  const [departments, locations, racks, pallets, allocMap] = await Promise.all([
    db.department.findMany({
      select: { id: true, code: true, name: true, active: true },
      orderBy: { code: "asc" },
      take: MAX_MASTER_ROWS,
    }),
    db.location.findMany({
      select: {
        id: true,
        code: true,
        name: true,
        type: true,
        departmentId: true,
        active: true,
        peakCrateCount: true,
      },
      orderBy: { code: "asc" },
      take: MAX_MASTER_ROWS,
    }),
    db.rack.findMany({
      select: {
        id: true,
        code: true,
        coldRoomId: true,
        active: true,
        _count: { select: { rows: true } },
      },
      orderBy: { code: "asc" },
      take: MAX_MASTER_ROWS,
    }),
    db.pallet.findMany({
      select: { id: true, code: true, rackId: true, active: true },
      orderBy: { code: "asc" },
      take: MAX_MASTER_ROWS,
    }),
    getAllocationMap(db, ["LOCATION", "RACK", "PALLET"]),
  ]);

  return {
    departments,
    locations: locations.map((loc) => ({
      id: loc.id,
      code: loc.code,
      barcode: allocMap.get(`LOCATION:${loc.id}`) ?? loc.code,
      name: loc.name,
      type: loc.type,
      ...(loc.departmentId ? { departmentId: loc.departmentId } : {}),
      active: loc.active,
      ...(loc.peakCrateCount !== null ? { peakCrateCount: loc.peakCrateCount } : {}),
    })),
    racks: racks.map((rk) => ({
      id: rk.id,
      code: rk.code,
      barcode: allocMap.get(`RACK:${rk.id}`) ?? rk.code,
      coldRoomId: rk.coldRoomId,
      ...(rk._count.rows > 0 ? { rowCount: rk._count.rows } : {}),
      active: rk.active,
    })),
    pallets: pallets.map((pl) => ({
      id: pl.id,
      code: pl.code,
      barcode: allocMap.get(`PALLET:${pl.id}`) ?? pl.code,
      ...(pl.rackId ? { rackId: pl.rackId } : {}),
      active: pl.active,
    })),
  };
}

export async function getStorageHierarchy(db: DbClient): Promise<{
  coldRooms: Location[];
  locations: Location[];
  racks: Rack[];
  rows: RackRow[];
  crates: StorageCrate[];
  trays: ProductTray[];
  binders: Binder[];
}> {
  const [locations, racks, rows, pallets, trays, binders, allocMap] = await Promise.all([
    db.location.findMany({
      select: {
        id: true,
        code: true,
        name: true,
        type: true,
        departmentId: true,
        active: true,
        peakCrateCount: true,
      },
      orderBy: { code: "asc" },
      take: MAX_MASTER_ROWS,
    }),
    db.rack.findMany({
      select: {
        id: true,
        code: true,
        coldRoomId: true,
        active: true,
        _count: { select: { rows: true } },
      },
      orderBy: { code: "asc" },
      take: MAX_MASTER_ROWS,
    }),
    db.rackRow.findMany({
      select: { id: true, rackId: true, rowNumber: true, code: true, active: true },
      orderBy: [{ rackId: "asc" }, { rowNumber: "asc" }],
      take: MAX_HIERARCHY_ROWS,
    }),
    db.pallet.findMany({
      select: { id: true, code: true, rowId: true, locationId: true, active: true },
      orderBy: { code: "asc" },
      take: MAX_HIERARCHY_ROWS,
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
        createdAt: true,
        updatedAt: true,
        version: true,
        locked: true,
      },
      orderBy: [{ binderId: "asc" }, { trayNumber: "asc" }],
      take: MAX_HIERARCHY_ROWS,
    }),
    db.binder.findMany({
      select: {
        id: true,
        productName: true,
        strength: true,
        productCode: true,
        lotNo: true,
        batchNo: true,
        batchSize: true,
        trayCount: true,
        departmentId: true,
        receivedFromFillingAt: true,
        stageId: true,
        locationId: true,
        equipmentId: true,
        coldRoomId: true,
        rackId: true,
        palletId: true,
        areaId: true,
        createdBy: true,
        createdAt: true,
        updatedAt: true,
        version: true,
        locked: true,
      },
      orderBy: { createdAt: "desc" },
      take: MAX_MASTER_ROWS,
    }),
    getAllocationMap(db, ["LOCATION", "RACK", "RACK_ROW", "PALLET", "TRAY", "BINDER"]),
  ]);

  const mappedLocations: Location[] = locations.map((loc) => ({
    id: loc.id,
    code: loc.code,
    barcode: allocMap.get(`LOCATION:${loc.id}`) ?? loc.code,
    name: loc.name,
    type: loc.type,
    ...(loc.departmentId ? { departmentId: loc.departmentId } : {}),
    active: loc.active,
    ...(loc.peakCrateCount !== null ? { peakCrateCount: loc.peakCrateCount } : {}),
  }));

  return {
    coldRooms: mappedLocations.filter((l) => l.type === "COLD_ROOM"),
    locations: mappedLocations,
    racks: racks.map((rk) => ({
      id: rk.id,
      code: rk.code,
      barcode: allocMap.get(`RACK:${rk.id}`) ?? rk.code,
      coldRoomId: rk.coldRoomId,
      ...(rk._count.rows > 0 ? { rowCount: rk._count.rows } : {}),
      active: rk.active,
    })),
    rows: rows.map((row) => ({
      id: row.id,
      rackId: row.rackId,
      rowNumber: row.rowNumber,
      code: row.code,
      barcode: allocMap.get(`RACK_ROW:${row.id}`) ?? `ROW-${row.code}`,
      active: row.active,
    })),
    crates: pallets.map((pl) => ({
      id: pl.id,
      code: pl.code,
      barcode: allocMap.get(`PALLET:${pl.id}`) ?? pl.code,
      ...(pl.rowId ? { rowId: pl.rowId } : {}),
      ...(pl.locationId ? { locationId: pl.locationId } : {}),
      active: pl.active,
    })),
    trays: trays.map((t) => ({
      id: t.id,
      binderId: t.binderId,
      trayNumber: t.trayNumber,
      barcode: allocMap.get(`TRAY:${t.id}`) ?? t.id,
      ...(t.quantity !== null ? { quantity: Number(t.quantity) } : {}),
      ...(t.creationDate ? { creationDate: t.creationDate.toISOString().slice(0, 10) } : {}),
      ...(t.expirationDate ? { expirationDate: t.expirationDate.toISOString().slice(0, 10) } : {}),
      ...(t.inspectionStatus ? { inspectionStatus: t.inspectionStatus } : {}),
      ...(t.palletId ? { crateId: t.palletId } : {}),
      stageId: t.stageId,
      ...(t.locationId ? { locationId: t.locationId } : {}),
      ...(t.equipmentId ? { equipmentId: t.equipmentId } : {}),
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
      version: t.version,
      locked: t.locked,
    })),
    binders: binders.map((b) => ({
      id: b.id,
      productName: b.productName,
      strength: b.strength,
      ...(b.productCode ? { productCode: b.productCode } : {}),
      lotNo: b.lotNo,
      batchNo: b.batchNo,
      ...(b.batchSize ? { batchSize: b.batchSize } : {}),
      ...(b.trayCount !== null ? { trayCount: b.trayCount } : {}),
      barcode: allocMap.get(`BINDER:${b.id}`) ?? b.id,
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
    })),
  };
}

async function registerBarcodeAllocation(
  tx: Prisma.TransactionClient,
  entityType: BarcodeEntity,
  entityId: string,
  barcode: string,
): Promise<void> {
  const cleanBarcode = barcode.trim();
  const canonical = canonicalizeBarcode(cleanBarcode);
  const conflict = await tx.barcodeAllocation.findUnique({
    where: { canonicalBarcode: canonical },
    select: { entityType: true, entityId: true },
  });
  if (conflict && !(conflict.entityType === entityType && conflict.entityId === entityId)) {
    throw new MasterValidationError(
      "DUPLICATE_BARCODE",
      `Barcode "${cleanBarcode}" is already assigned to another record.`,
      409,
    );
  }
  await tx.barcodeAllocation.upsert({
    where: { entityType_entityId: { entityType, entityId } },
    create: {
      entityType,
      entityId,
      barcode: cleanBarcode,
      canonicalBarcode: canonical,
    },
    update: {
      barcode: cleanBarcode,
      canonicalBarcode: canonical,
    },
  });
}

export async function createMasterEntity(
  tx: Prisma.TransactionClient,
  type: MasterEntityType,
  payload: Record<string, unknown>,
  actor: AuthUserDto,
  reason: string,
): Promise<{ entity: unknown }> {
  const rawCode = typeof payload.code === "string" ? payload.code.trim() : "";
  if (!rawCode) {
    throw new MasterValidationError("VALIDATION_ERROR", "Entity Code is required and cannot be empty.");
  }
  const cleanCode = rawCode.toUpperCase();

  if (type === "departments") {
    const name = typeof payload.name === "string" ? payload.name.trim() : "";
    if (!name) throw new MasterValidationError("VALIDATION_ERROR", "Department name is required.");
    const existing = await tx.department.findFirst({
      where: { code: { equals: cleanCode, mode: "insensitive" } },
      select: { id: true },
    });
    if (existing) {
      throw new MasterValidationError("DUPLICATE_CODE", `Department code "${cleanCode}" already exists.`, 409);
    }
    const id = typeof payload.id === "string" && payload.id.trim() ? payload.id.trim() : makeEntityId("dept", cleanCode);
    const created = await tx.department.create({
      data: {
        id,
        code: cleanCode,
        name,
        active: payload.active !== undefined ? Boolean(payload.active) : true,
      },
      select: { id: true, code: true, name: true, active: true },
    });
    await appendAuthAudit(tx, {
      actorUserId: actor.userId,
      actorFullName: actor.fullName,
      action: "CREATE",
      entityType: "DEPARTMENT",
      entityId: created.id,
      reason,
      newValue: created as unknown as Prisma.InputJsonValue,
    });
    return { entity: created };
  }

  if (type === "locations") {
    const name = typeof payload.name === "string" ? payload.name.trim() : "";
    if (!name) throw new MasterValidationError("VALIDATION_ERROR", "Location name is required.");
    const locType: LocationType = payload.type === "AREA" ? "AREA" : "COLD_ROOM";
    const existing = await tx.location.findFirst({
      where: { code: { equals: cleanCode, mode: "insensitive" } },
      select: { id: true },
    });
    if (existing) {
      throw new MasterValidationError("DUPLICATE_CODE", `Location code "${cleanCode}" already exists.`, 409);
    }
    const id = typeof payload.id === "string" && payload.id.trim() ? payload.id.trim() : makeEntityId("loc", cleanCode);
    const departmentId = typeof payload.departmentId === "string" && payload.departmentId.trim() ? payload.departmentId.trim() : null;
    if (departmentId) {
      const dept = await tx.department.findUnique({ where: { id: departmentId }, select: { id: true } });
      if (!dept) throw new MasterValidationError("INVALID_DEPARTMENT", "Selected department does not exist.");
    }
    const prefix = locType === "COLD_ROOM" ? "ROOM" : "AREA";
    const barcode = typeof payload.barcode === "string" && payload.barcode.trim()
      ? payload.barcode.trim()
      : `${prefix}-${cleanCode}`;

    const created = await tx.location.create({
      data: {
        id,
        code: cleanCode,
        name,
        type: locType,
        departmentId,
        active: payload.active !== undefined ? Boolean(payload.active) : true,
      },
      select: { id: true, code: true, name: true, type: true, departmentId: true, active: true },
    });
    await registerBarcodeAllocation(tx, "LOCATION", created.id, barcode);
    const dto = {
      ...created,
      barcode,
      ...(created.departmentId ? { departmentId: created.departmentId } : {}),
    };
    await appendAuthAudit(tx, {
      actorUserId: actor.userId,
      actorFullName: actor.fullName,
      action: "CREATE",
      entityType: "LOCATION",
      entityId: created.id,
      reason,
      newValue: dto as unknown as Prisma.InputJsonValue,
    });
    return { entity: dto };
  }

  if (type === "racks") {
    const coldRoomId = typeof payload.coldRoomId === "string" && payload.coldRoomId.trim() ? payload.coldRoomId.trim() : "";
    const room = await tx.location.findFirst({
      where: { id: coldRoomId, type: "COLD_ROOM", active: true },
      select: { id: true, code: true },
    });
    if (!room) {
      throw new MasterValidationError("INVALID_COLD_ROOM", "Select an active cold room for this rack.");
    }
    const existing = await tx.rack.findFirst({
      where: { code: { equals: cleanCode, mode: "insensitive" } },
      select: { id: true },
    });
    if (existing) {
      throw new MasterValidationError("DUPLICATE_CODE", `Rack code "${cleanCode}" already exists.`, 409);
    }

    let barcode = typeof payload.barcode === "string" ? payload.barcode.trim() : "";
    if (!barcode) {
      const [generated] = await allocateGeneratedBarcodes(tx, "RACK", 1, { locationCode: room.code });
      barcode = generated || cleanCode;
    }

    const id = typeof payload.id === "string" && payload.id.trim() ? payload.id.trim() : makeEntityId("rk", cleanCode);
    const created = await tx.rack.create({
      data: {
        id,
        code: cleanCode,
        coldRoomId: room.id,
        active: payload.active !== undefined ? Boolean(payload.active) : true,
      },
      select: { id: true, code: true, coldRoomId: true, active: true },
    });
    await registerBarcodeAllocation(tx, "RACK", created.id, barcode);
    const dto: Rack = { ...created, barcode };
    await appendAuthAudit(tx, {
      actorUserId: actor.userId,
      actorFullName: actor.fullName,
      action: "CREATE",
      entityType: "RACK",
      entityId: created.id,
      reason,
      newValue: dto as unknown as Prisma.InputJsonValue,
    });
    return { entity: dto };
  }

  if (type === "pallets") {
    const existing = await tx.pallet.findFirst({
      where: { code: { equals: cleanCode, mode: "insensitive" } },
      select: { id: true },
    });
    if (existing) {
      throw new MasterValidationError("DUPLICATE_CODE", `Pallet code "${cleanCode}" already exists.`, 409);
    }

    const rackId = typeof payload.rackId === "string" && payload.rackId.trim() ? payload.rackId.trim() : null;
    if (rackId) {
      const rack = await tx.rack.findUnique({ where: { id: rackId }, select: { id: true } });
      if (!rack) throw new MasterValidationError("INVALID_RACK", "Selected rack does not exist.");
    }

    let barcode = typeof payload.barcode === "string" ? payload.barcode.trim() : "";
    if (!barcode) {
      const [generated] = await allocateGeneratedBarcodes(tx, "PALLET", 1);
      barcode = generated || cleanCode;
    }

    const id = typeof payload.id === "string" && payload.id.trim() ? payload.id.trim() : makeEntityId("pl", cleanCode);
    const created = await tx.pallet.create({
      data: {
        id,
        code: cleanCode,
        rackId,
        active: payload.active !== undefined ? Boolean(payload.active) : true,
      },
      select: { id: true, code: true, rackId: true, active: true },
    });
    await registerBarcodeAllocation(tx, "PALLET", created.id, barcode);
    const dto: Pallet = {
      id: created.id,
      code: created.code,
      barcode,
      ...(created.rackId ? { rackId: created.rackId } : {}),
      active: created.active,
    };
    await appendAuthAudit(tx, {
      actorUserId: actor.userId,
      actorFullName: actor.fullName,
      action: "CREATE",
      entityType: "PALLET",
      entityId: created.id,
      reason,
      newValue: dto as unknown as Prisma.InputJsonValue,
    });
    return { entity: dto };
  }

  throw new MasterValidationError("INVALID_ENTITY_TYPE", `Unknown master entity type: ${type}`);
}

export async function updateMasterEntity(
  tx: Prisma.TransactionClient,
  type: MasterEntityType,
  id: string,
  updates: Record<string, unknown>,
  actor: AuthUserDto,
  reason: string,
): Promise<{ entity: unknown }> {
  if (type === "departments") {
    const current = await tx.department.findUnique({ where: { id } });
    if (!current) throw new MasterValidationError("NOT_FOUND", `Department ${id} not found.`, 404);
    const nextCode = typeof updates.code === "string" && updates.code.trim() ? updates.code.trim().toUpperCase() : current.code;
    if (nextCode !== current.code) {
      const dup = await tx.department.findFirst({ where: { id: { not: id }, code: { equals: nextCode, mode: "insensitive" } }, select: { id: true } });
      if (dup) throw new MasterValidationError("DUPLICATE_CODE", `Code "${nextCode}" is already in use.`, 409);
    }
    const updated = await tx.department.update({
      where: { id },
      data: {
        code: nextCode,
        name: typeof updates.name === "string" ? updates.name.trim() : current.name,
        active: updates.active !== undefined ? Boolean(updates.active) : current.active,
      },
      select: { id: true, code: true, name: true, active: true },
    });
    await appendAuthAudit(tx, {
      actorUserId: actor.userId,
      actorFullName: actor.fullName,
      action: "MODIFY",
      entityType: "DEPARTMENT",
      entityId: id,
      oldValue: current as unknown as Prisma.InputJsonValue,
      newValue: updated as unknown as Prisma.InputJsonValue,
      reason,
    });
    return { entity: updated };
  }

  if (type === "locations") {
    const current = await tx.location.findUnique({ where: { id } });
    if (!current) throw new MasterValidationError("NOT_FOUND", `Location ${id} not found.`, 404);
    const nextType: LocationType =
      updates.type === undefined
        ? current.type
        : updates.type === "COLD_ROOM" || updates.type === "AREA"
        ? updates.type
        : (() => { throw new MasterValidationError("INVALID_LOCATION_TYPE", "Select a cold room or process area."); })();

    if (nextType === "AREA" && current.type === "COLD_ROOM") {
      const rackCount = await tx.rack.count({ where: { coldRoomId: id } });
      if (rackCount > 0) {
        throw new MasterValidationError("LOCATION_HAS_RACKS", "Move all racks out of this room before changing it to a process area.");
      }
    }

    const updated = await tx.location.update({
      where: { id },
      data: {
        name: typeof updates.name === "string" ? updates.name.trim() : current.name,
        type: nextType,
        departmentId: updates.departmentId === undefined
          ? current.departmentId
          : (typeof updates.departmentId === "string" && updates.departmentId.trim() ? updates.departmentId.trim() : null),
        active: updates.active !== undefined ? Boolean(updates.active) : current.active,
      },
      select: { id: true, code: true, name: true, type: true, departmentId: true, active: true },
    });
    await appendAuthAudit(tx, {
      actorUserId: actor.userId,
      actorFullName: actor.fullName,
      action: "MODIFY",
      entityType: "LOCATION",
      entityId: id,
      oldValue: current as unknown as Prisma.InputJsonValue,
      newValue: updated as unknown as Prisma.InputJsonValue,
      reason,
    });
    return { entity: updated };
  }

  if (type === "racks") {
    const current = await tx.rack.findUnique({ where: { id } });
    if (!current) throw new MasterValidationError("NOT_FOUND", `Rack ${id} not found.`, 404);
    const nextColdRoomId = typeof updates.coldRoomId === "string" && updates.coldRoomId.trim()
      ? updates.coldRoomId.trim()
      : current.coldRoomId;
    const room = await tx.location.findFirst({
      where: { id: nextColdRoomId, type: "COLD_ROOM", active: true },
      select: { id: true },
    });
    if (!room) {
      throw new MasterValidationError("INVALID_COLD_ROOM", "A rack must belong to an active cold room.");
    }

    const updated = await tx.rack.update({
      where: { id },
      data: {
        coldRoomId: nextColdRoomId,
        active: updates.active !== undefined ? Boolean(updates.active) : current.active,
      },
      select: { id: true, code: true, coldRoomId: true, active: true },
    });
    if (typeof updates.barcode === "string" && updates.barcode.trim()) {
      await registerBarcodeAllocation(tx, "RACK", id, updates.barcode.trim());
    }
    await appendAuthAudit(tx, {
      actorUserId: actor.userId,
      actorFullName: actor.fullName,
      action: "MODIFY",
      entityType: "RACK",
      entityId: id,
      oldValue: current as unknown as Prisma.InputJsonValue,
      newValue: updated as unknown as Prisma.InputJsonValue,
      reason,
    });
    return { entity: updated };
  }

  if (type === "pallets") {
    const current = await tx.pallet.findUnique({ where: { id } });
    if (!current) throw new MasterValidationError("NOT_FOUND", `Pallet ${id} not found.`, 404);
    const nextRackId = updates.rackId === undefined
      ? current.rackId
      : (typeof updates.rackId === "string" && updates.rackId.trim() ? updates.rackId.trim() : null);

    const updated = await tx.pallet.update({
      where: { id },
      data: {
        rackId: nextRackId,
        active: updates.active !== undefined ? Boolean(updates.active) : current.active,
      },
      select: { id: true, code: true, rackId: true, active: true },
    });
    if (typeof updates.barcode === "string" && updates.barcode.trim()) {
      await registerBarcodeAllocation(tx, "PALLET", id, updates.barcode.trim());
    }
    await appendAuthAudit(tx, {
      actorUserId: actor.userId,
      actorFullName: actor.fullName,
      action: "MODIFY",
      entityType: "PALLET",
      entityId: id,
      oldValue: current as unknown as Prisma.InputJsonValue,
      newValue: updated as unknown as Prisma.InputJsonValue,
      reason,
    });
    return { entity: updated };
  }

  throw new MasterValidationError("INVALID_ENTITY_TYPE", `Unknown master entity type: ${type}`);
}

export async function createStorageRack(
  tx: Prisma.TransactionClient,
  payload: { code: string; coldRoomId: string; rowCount: number },
  actor: AuthUserDto,
  reason: string,
): Promise<{ rack: Rack; rows: RackRow[] }> {
  const code = payload.code.trim().toUpperCase();
  if (!code) throw new MasterValidationError("VALIDATION_ERROR", "Rack code is required.");
  if (!Number.isSafeInteger(payload.rowCount) || payload.rowCount < 1 || payload.rowCount > 100) {
    throw new MasterValidationError("INVALID_ROW_COUNT", "Rack row count must be between 1 and 100.");
  }

  const room = await tx.location.findFirst({
    where: { id: payload.coldRoomId, type: "COLD_ROOM", active: true },
    select: { id: true },
  });
  if (!room) throw new MasterValidationError("INVALID_COLD_ROOM", "Select an active cold room.");

  const existing = await tx.rack.findFirst({
    where: { code: { equals: code, mode: "insensitive" } },
    select: { id: true },
  });
  if (existing) throw new MasterValidationError("DUPLICATE_CODE", `Rack code ${code} already exists.`, 409);

  const rackId = `rack-${randomUUID()}`;
  const rackBarcode = `RACK-${code}`;
  await tx.rack.create({
    data: { id: rackId, code, coldRoomId: room.id, active: true },
  });
  await registerBarcodeAllocation(tx, "RACK", rackId, rackBarcode);

  const rows: RackRow[] = [];
  for (let index = 0; index < payload.rowCount; index += 1) {
    const rowNumber = index + 1;
    const rowCode = `${code}-ROW-${String(rowNumber).padStart(2, "0")}`;
    const rowBarcode = `ROW-${rowCode}`;
    const rowId = `${rackId}-row-${rowNumber}`;
    await tx.rackRow.create({
      data: { id: rowId, rackId, rowNumber, code: rowCode, active: true },
    });
    await registerBarcodeAllocation(tx, "RACK_ROW", rowId, rowBarcode);
    rows.push({
      id: rowId,
      rackId,
      rowNumber,
      code: rowCode,
      barcode: rowBarcode,
      active: true,
    });
  }

  const rack: Rack = {
    id: rackId,
    code,
    barcode: rackBarcode,
    coldRoomId: room.id,
    rowCount: payload.rowCount,
    active: true,
  };

  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "STORAGE_RACK_CREATED",
    entityType: "RACK",
    entityId: rack.id,
    newValue: { rack, rows } as unknown as Prisma.InputJsonValue,
    reason,
  });

  return { rack, rows };
}

export async function createStorageCrate(
  tx: Prisma.TransactionClient,
  payload: { code: string },
  actor: AuthUserDto,
  reason: string,
): Promise<{ crate: StorageCrate }> {
  const code = payload.code.trim().toUpperCase();
  if (!code) throw new MasterValidationError("VALIDATION_ERROR", "Crate code is required.");

  const existing = await tx.pallet.findFirst({
    where: { code: { equals: code, mode: "insensitive" } },
    select: { id: true },
  });
  if (existing) throw new MasterValidationError("DUPLICATE_CODE", `Crate code ${code} already exists.`, 409);

  const id = `crate-${randomUUID()}`;
  const barcode = `CRATE-${code}`;
  await tx.pallet.create({
    data: { id, code, active: true },
  });
  await registerBarcodeAllocation(tx, "PALLET", id, barcode);

  const crate: StorageCrate = { id, code, barcode, active: true };
  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "STORAGE_CRATE_CREATED",
    entityType: "PALLET",
    entityId: crate.id,
    newValue: crate as unknown as Prisma.InputJsonValue,
    reason,
  });

  return { crate };
}

export async function resolveBarcode(
  db: DbClient,
  code: string,
): Promise<{
  found: boolean;
  entityType?: "PALLET" | "RACK" | "ROW" | "CRATE" | "LOCATION" | "BINDER" | "TRAY";
  entity?: unknown;
  details?: string;
}> {
  const q = code.trim();
  if (!q) return { found: false };

  const alloc = await db.barcodeAllocation.findUnique({
    where: { canonicalBarcode: canonicalizeBarcode(q) },
  });

  if (!alloc) {
    return { found: false };
  }

  if (alloc.entityType === "PALLET") {
    const pallet = await db.pallet.findUnique({ where: { id: alloc.entityId } });
    if (pallet) {
      return {
        found: true,
        entityType: "PALLET",
        entity: { ...pallet, barcode: alloc.barcode },
        details: `Pallet ${pallet.code}`,
      };
    }
  } else if (alloc.entityType === "RACK") {
    const rack = await db.rack.findUnique({ where: { id: alloc.entityId } });
    if (rack) {
      return {
        found: true,
        entityType: "RACK",
        entity: { ...rack, barcode: alloc.barcode },
        details: `Rack ${rack.code}`,
      };
    }
  } else if (alloc.entityType === "RACK_ROW") {
    const row = await db.rackRow.findUnique({ where: { id: alloc.entityId } });
    if (row) {
      return {
        found: true,
        entityType: "ROW",
        entity: { ...row, barcode: alloc.barcode },
        details: `Row ${row.code}`,
      };
    }
  } else if (alloc.entityType === "LOCATION") {
    const loc = await db.location.findUnique({ where: { id: alloc.entityId } });
    if (loc) {
      return {
        found: true,
        entityType: "LOCATION",
        entity: { ...loc, barcode: alloc.barcode },
        details: `${loc.type === "COLD_ROOM" ? "Cold Room" : "Area"} ${loc.name}`,
      };
    }
  } else if (alloc.entityType === "BINDER") {
    const binder = await db.binder.findUnique({ where: { id: alloc.entityId } });
    if (binder) {
      return {
        found: true,
        entityType: "BINDER",
        entity: { ...binder, barcode: alloc.barcode },
        details: `${binder.productName} · Lot ${binder.lotNo}`,
      };
    }
  } else if (alloc.entityType === "TRAY") {
    const tray = await db.productTray.findUnique({ where: { id: alloc.entityId } });
    if (tray) {
      return {
        found: true,
        entityType: "TRAY",
        entity: { ...tray, barcode: alloc.barcode },
        details: `Tray #${tray.trayNumber}`,
      };
    }
  }

  return { found: false };
}

export async function reprintBarcode(
  tx: Prisma.TransactionClient,
  id: string,
  entityType: string,
  labelSize: "50x25" | "100x50",
  actor: AuthUserDto,
  reason: string,
): Promise<{ reprinted: boolean; entityId: string; labelSize: string }> {
  const at = new Date().toISOString();
  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "BARCODE_REPRINT",
    entityType,
    entityId: id,
    field: "labelPrint",
    newValue: { labelSize, timestamp: at },
    reason,
  });
  return { reprinted: true, entityId: id, labelSize };
}
