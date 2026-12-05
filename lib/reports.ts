import { Prisma, PrismaClient } from "@prisma/client";
import { computeAllHoldClocks } from "./monitoring/holdclocks";
import { checksumPayload } from "./backups";
import { appendAuthAudit } from "./auth/audit";
import type { AuthUserDto } from "./auth/user";
import type { MovementEvent } from "../src/domain/types";

type DbClient = PrismaClient | Prisma.TransactionClient;

const MAX_REPORT_ROWS = 20_000;

export type ReportFilters = {
  from?: string;
  to?: string;
  departmentId?: string;
  userId?: string;
  locationId?: string;
  rackId?: string;
};

function parseDateBound(value: string | undefined, endOfDay = false): Date | undefined {
  if (!value) return undefined;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? `${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`
    : value;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export function reportDateRange(filters: ReportFilters): { gte?: Date; lte?: Date } {
  const gte = parseDateBound(filters.from);
  const lte = parseDateBound(filters.to, true);
  return {
    ...(gte ? { gte } : {}),
    ...(lte ? { lte } : {}),
  };
}

function scopeWhere(actor: AuthUserDto, filters: ReportFilters): Prisma.ProductTrayWhereInput {
  const where: Prisma.ProductTrayWhereInput = {};
  if (filters.departmentId) where.binder = { ...(where.binder as object), departmentId: filters.departmentId };
  // HOD users without ADMIN see only their own department (SPEC R7).
  if (actor.roles.includes("HOD") && !actor.roles.includes("ADMIN")) {
    where.binder = { ...(where.binder as object), departmentId: actor.departmentId };
  }
  return where;
}

/** RPT-CR-01: products currently held in cold rooms. */
export async function getColdRoomInventoryReport(db: DbClient, actor: AuthUserDto, filters: ReportFilters = {}) {
  const where = scopeWhere(actor, filters);
  const trays = await db.productTray.findMany({
    where: {
      ...where,
      ...(filters.rackId ? { rackId: filters.rackId } : {}),
      OR: [{ rackId: { not: null } }, { locationId: { not: null } }],
    },
    select: {
      id: true,
      quantity: true,
      stageId: true,
      rackId: true,
      locationId: true,
      rack: { select: { id: true, code: true, coldRoomId: true } },
      location: { select: { id: true, code: true, name: true, type: true } },
      binder: {
        select: {
          id: true,
          productName: true,
          strength: true,
          lotNo: true,
          batchNo: true,
          departmentId: true,
        },
      },
    },
    orderBy: { id: "asc" },
    take: MAX_REPORT_ROWS,
  });

  const locations = await db.location.findMany({
    where: { type: "COLD_ROOM" },
    select: { id: true, code: true, name: true },
  });
  const coldRoomIds = new Set(locations.map((l) => l.id));

  const rows = trays
    .filter((tray) => {
      if (filters.locationId && tray.locationId !== filters.locationId && tray.rack?.coldRoomId !== filters.locationId) {
        return false;
      }
      const roomId = tray.location?.type === "COLD_ROOM" ? tray.location.id : tray.rack?.coldRoomId;
      return roomId ? coldRoomIds.has(roomId) : false;
    })
    .map((tray) => ({
      trayId: tray.id,
      productName: tray.binder.productName,
      strength: tray.binder.strength,
      lotNo: tray.binder.lotNo,
      batchNo: tray.binder.batchNo,
      departmentId: tray.binder.departmentId,
      quantity: tray.quantity === null ? null : Number(tray.quantity),
      stageId: tray.stageId,
      coldRoomId: tray.location?.type === "COLD_ROOM" ? tray.location.id : tray.rack?.coldRoomId ?? null,
      coldRoomCode: tray.location?.type === "COLD_ROOM" ? tray.location.code : null,
      rackId: tray.rackId,
      rackCode: tray.rack?.code ?? null,
      locationId: tray.locationId,
      locationName: tray.location?.name ?? null,
    }));

  const totals = rows.reduce(
    (acc, row) => ({
      trays: acc.trays + 1,
      quantity: acc.quantity + (row.quantity ?? 0),
      missingQuantity: acc.missingQuantity + (row.quantity === null ? 1 : 0),
    }),
    { trays: 0, quantity: 0, missingQuantity: 0 },
  );

  const data = { generatedAt: new Date().toISOString(), filters, totals, rows };
  return { ...data, checksum: checksumPayload(data) };
}

/** RPT-TM-04: movement events plus derived hold-clock status in a date range. */
export async function getMovementHoldTimeReport(db: DbClient, actor: AuthUserDto, filters: ReportFilters = {}) {
  const range = reportDateRange(filters);
  const eventWhere: Prisma.MovementEventWhereInput = {
    ...(range.gte || range.lte ? { at: range } : {}),
    ...(filters.userId ? { actorUserId: filters.userId } : {}),
    ...(filters.rackId ? { rackId: filters.rackId } : {}),
    ...(filters.departmentId || (actor.roles.includes("HOD") && !actor.roles.includes("ADMIN"))
      ? { binder: { departmentId: filters.departmentId ?? actor.departmentId } }
      : {}),
  };

  const [events, { clocks, truncated }] = await Promise.all([
    db.movementEvent.findMany({
      where: eventWhere,
      orderBy: [{ at: "desc" }, { id: "desc" }],
      take: MAX_REPORT_ROWS,
      select: {
        id: true,
        binderId: true,
        trayId: true,
        type: true,
        stageId: true,
        fromSnapshot: true,
        toSnapshot: true,
        locationId: true,
        locationName: true,
        equipmentId: true,
        rackId: true,
        remarks: true,
        at: true,
        actorUserId: true,
        durationMs: true,
        actor: { select: { fullName: true } },
        binder: {
          select: {
            productName: true,
            lotNo: true,
            batchNo: true,
            departmentId: true,
          },
        },
      },
    }),
    computeAllHoldClocks(db, {
      departmentId:
        filters.departmentId ??
        (actor.roles.includes("HOD") && !actor.roles.includes("ADMIN") ? actor.departmentId : undefined),
    }),
  ]);

  const mappedEvents: MovementEvent[] = events.map((e) => ({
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
    actor: e.actor,
    ...(e.durationMs !== null ? { durationMs: Number(e.durationMs) } : {}),
  }));

  const activeClocks = clocks
    .filter((clock) => clock.open && (clock.level === "WARNING" || clock.level === "EXCEEDED"))
    .map((clock) => ({
      clockKey: clock.clockKey,
      trayId: clock.trayId,
      binderId: clock.binderId,
      ruleId: clock.ruleId,
      ruleName: clock.ruleName,
      level: clock.level,
      startedAt: clock.startedAt,
      elapsedMs: clock.elapsedMs,
      limitMs: clock.limitMs,
      percent: clock.percent,
      limitOverridden: clock.limitOverridden === true,
      ...(clock.productName ? { productName: clock.productName } : {}),
      ...(clock.lotNo ? { lotNo: clock.lotNo } : {}),
      ...(clock.batchNo ? { batchNo: clock.batchNo } : {}),
    }));

  const data = {
    generatedAt: new Date().toISOString(),
    filters,
    truncated: truncated || events.length >= MAX_REPORT_ROWS,
    totals: {
      events: mappedEvents.length,
      exceededClocks: activeClocks.filter((c) => c.level === "EXCEEDED").length,
      warningClocks: activeClocks.filter((c) => c.level === "WARNING").length,
    },
    clocks: activeClocks,
    events: mappedEvents,
  };
  return { ...data, checksum: checksumPayload(data) };
}

/** RPT-AU-11: personnel directory with roles and last sign-in. */
export async function getActiveUsersReport(db: DbClient) {
  const [users, groups] = await Promise.all([
    db.appUser.findMany({
      select: {
        id: true,
        userId: true,
        fullName: true,
        departmentId: true,
        status: true,
        lastLoginAt: true,
        mustChangePassword: true,
        failedAttempts: true,
        department: { select: { code: true, name: true } },
        groupMemberships: {
          where: { group: { active: true } },
          select: { group: { select: { name: true, role: true } } },
        },
      },
      orderBy: { userIdCanonical: "asc" },
      take: 10_000,
    }),
    db.appGroup.findMany({
      select: { id: true, name: true, role: true, active: true },
      take: 2_000,
    }),
  ]);

  const rows = users.map((user) => ({
    id: user.id,
    userId: user.userId,
    fullName: user.fullName,
    departmentId: user.departmentId,
    departmentName: user.department.name,
    departmentCode: user.department.code,
    status: user.status,
    roles: Array.from(new Set(user.groupMemberships.map((m) => m.group.role))),
    groups: user.groupMemberships.map((m) => m.group.name),
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    mustChangePassword: user.mustChangePassword,
    failedAttempts: user.failedAttempts,
  }));

  const data = {
    generatedAt: new Date().toISOString(),
    totals: {
      users: rows.length,
      active: rows.filter((r) => r.status === "ACTIVE").length,
      roles: Array.from(new Set(rows.flatMap((r) => r.roles))),
    },
    groups,
    rows,
  };
  return { ...data, checksum: checksumPayload(data) };
}

/** RPT-BATCH: full batch/binder dossier — binder, trays, signatures, recent movements. */
export async function getBatchReport(db: DbClient, binderId: string) {
  const binder = await db.binder.findUnique({
    where: { id: binderId },
    include: {
      stage: { select: { id: true, name: true, kind: true } },
      department: { select: { code: true, name: true } },
      creator: { select: { userId: true, fullName: true } },
      trays: {
        orderBy: { trayNumber: "asc" },
        take: 5_000,
        select: {
          id: true,
          trayNumber: true,
          quantity: true,
          inspectionStatus: true,
          inspectedVialCount: true,
          uninspectedVialCount: true,
          stageId: true,
          locationId: true,
          rackId: true,
          createdAt: true,
        },
      },
      signatures: {
        orderBy: [{ at: "asc" }, { id: "asc" }],
        take: 500,
        select: {
          id: true,
          meaning: true,
          signerUserId: true,
          signerFullName: true,
          at: true,
        },
      },
    },
  });
  if (!binder) return null;

  const events = await db.movementEvent.findMany({
    where: { binderId },
    orderBy: [{ at: "desc" }, { id: "desc" }],
    take: 2_000,
    select: {
      id: true,
      trayId: true,
      type: true,
      stageId: true,
      remarks: true,
      at: true,
      actorUserId: true,
      actor: { select: { fullName: true } },
    },
  });

  const data = {
    generatedAt: new Date().toISOString(),
    binder: {
      id: binder.id,
      productCode: binder.productCode,
      productName: binder.productName,
      strength: binder.strength,
      lotNo: binder.lotNo,
      batchNo: binder.batchNo,
      batchSize: binder.batchSize,
      trayCount: binder.trayCount,
      stage: binder.stage,
      department: binder.department,
      createdBy: binder.creator.fullName,
      createdAt: binder.createdAt.toISOString(),
      locked: binder.locked,
    },
    totals: {
      trays: binder.trays.length,
      signatures: binder.signatures.length,
      events: events.length,
    },
    trays: binder.trays.map((tray) => ({
      ...tray,
      quantity: tray.quantity === null ? null : Number(tray.quantity),
      createdAt: tray.createdAt.toISOString(),
    })),
    signatures: binder.signatures.map((sig) => ({ ...sig, at: sig.at.toISOString() })),
    events: events.map((event) => ({ ...event, at: event.at.toISOString() })),
  };
  return { ...data, checksum: checksumPayload(data) };
}

/** RPT-PRINT-LOG: audit trail of report print/export events. */
export async function getPrintLogReport(db: DbClient, filters: ReportFilters = {}) {
  const range = reportDateRange(filters);
  const rows = await db.auditEntry.findMany({
    where: {
      action: "REPORT_PRINTED",
      ...(range.gte || range.lte ? { at: range } : {}),
      ...(filters.userId ? { actorUserId: filters.userId } : {}),
    },
    orderBy: [{ at: "desc" }, { seq: "desc" }],
    take: MAX_REPORT_ROWS,
    select: {
      seq: true,
      at: true,
      actorUserId: true,
      actorFullName: true,
      entityId: true,
      newValue: true,
      reason: true,
    },
  });

  const data = {
    generatedAt: new Date().toISOString(),
    filters,
    truncated: rows.length >= MAX_REPORT_ROWS,
    totals: { entries: rows.length },
    rows: rows.map((row) => ({
      seq: row.seq.toString(),
      at: row.at.toISOString(),
      actorUserId: row.actorUserId,
      actorFullName: row.actorFullName,
      reportType: row.entityId,
      detail: row.newValue,
      reason: row.reason,
    })),
  };
  return { ...data, checksum: checksumPayload(data) };
}

/** Audit a report print/export event (SPEC R5, R9). */
export async function logReportPrint(
  tx: Prisma.TransactionClient,
  actor: AuthUserDto,
  entry: {
    reportType: string;
    filters: Record<string, unknown>;
    checksum?: string;
    format: "SCREEN" | "CSV" | "PDF";
  },
): Promise<void> {
  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "REPORT_PRINTED",
    entityType: "REPORT",
    entityId: entry.reportType,
    newValue: {
      format: entry.format,
      filters: entry.filters,
      checksum: entry.checksum ?? null,
    } as unknown as Prisma.InputJsonValue,
    reason: `${entry.format} export of ${entry.reportType} report`,
  });
}

