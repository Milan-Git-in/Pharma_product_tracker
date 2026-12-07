import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { appendAuthAudit } from "./auth/audit";
import type { AuthUserDto } from "./auth/user";
import { canonicalizeBarcode } from "./masters/masters";

type DbClient = PrismaClient | Prisma.TransactionClient;

export class DeliveryValidationError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export type DeliveryStatusValue = "ACTIVE" | "RETURNED";

export type DeliveryItemDto = {
  id: string;
  binderId: string;
  trayId: string | null;
  productName: string;
  strength: string;
  lotNo: string;
  batchNo: string;
  trayNumber: number | null;
};

export type DeliveryDto = {
  id: string;
  code: string;
  status: DeliveryStatusValue;
  notes: string | null;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  items: DeliveryItemDto[];
};

const DELIVERY_INCLUDE = {
  creator: { select: { userId: true, fullName: true } },
  items: {
    orderBy: { createdAt: "asc" as const },
    include: {
      binder: {
        select: { productName: true, strength: true, lotNo: true, batchNo: true },
      },
      tray: { select: { trayNumber: true } },
    },
  },
} satisfies Prisma.DeliveryInclude;

type DeliveryRow = Prisma.DeliveryGetPayload<{ include: typeof DELIVERY_INCLUDE }>;

function toDto(row: DeliveryRow): DeliveryDto {
  return {
    id: row.id,
    code: row.code,
    status: row.status,
    notes: row.notes,
    createdBy: row.creator.userId,
    createdByName: row.creator.fullName,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
    items: row.items.map((item) => ({
      id: item.id,
      binderId: item.binderId,
      trayId: item.trayId,
      productName: item.binder.productName,
      strength: item.binder.strength,
      lotNo: item.binder.lotNo,
      batchNo: item.binder.batchNo,
      trayNumber: item.tray?.trayNumber ?? null,
    })),
  };
}

export function canonicalizeDeliveryCode(code: string): string {
  return code.trim().toLowerCase();
}

function validateCode(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new DeliveryValidationError(400, "VALIDATION_ERROR", "Delivery code is required.");
  }
  const code = raw.trim();
  if (code.length < 1 || code.length > 100) {
    throw new DeliveryValidationError(400, "VALIDATION_ERROR", "Delivery code must be 1-100 characters.");
  }
  return code;
}

async function assertCodeAvailable(
  db: DbClient,
  canonical: string,
  excludeId?: string,
): Promise<void> {
  const existing = await db.delivery.findFirst({
    where: { codeCanonical: canonical, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true, code: true },
  });
  if (existing) {
    throw new DeliveryValidationError(
      409,
      "DELIVERY_CODE_TAKEN",
      `Delivery code "${existing.code}" is already in use.`,
    );
  }
}

export type DeliveryItemInput = { binderId?: string; trayId?: string; ref?: string };

type TrayStageRow = {
  id: string;
  stageId: string;
  stage: { kind: "START" | "PROCESS" | "STORAGE" | "END" | "CORRIDOR" };
};

/**
 * Delivery eligibility is deliberately deeper than the tray's current stage:
 * trays circulate non-linearly (VI -> cold room -> packing -> cold room ->
 * packed -> cold room -> delivery). A tray qualifies when:
 *  - it is AT an END-kind stage (Packed), or
 *  - it sits at the packing stage — any PROCESS stage with a configured
 *    transition into an END-kind stage (packing happens because there is an
 *    order, so the delivery assignment/sticker belongs there), or
 *  - it sits in STORAGE (cold room) having just come from an END-kind stage —
 *    the most recent STAGE_ENTER for a different stage was Packed.
 * Cold-room self-loop entries are ignored by the "different stage" filter.
 */
async function trayIsDeliveryReady(db: DbClient, tray: TrayStageRow): Promise<boolean> {
  if (tray.stage.kind === "END") return true;
  if (tray.stage.kind === "PROCESS") {
    const onward = await db.workflowTransition.findMany({
      where: { fromStageId: tray.stageId },
      select: { toStage: { select: { kind: true } } },
    });
    return onward.some((transition) => transition.toStage.kind === "END");
  }
  if (tray.stage.kind !== "STORAGE") return false;
  // Corridor transit stages are transparent: a tray returning to cold room via
  // the corridor is still "returning from" the stage before the corridor.
  const corridorStages = await db.workflowStage.findMany({
    where: { kind: "CORRIDOR", active: true },
    select: { id: true },
  });
  const previousEnter = await db.movementEvent.findFirst({
    where: {
      trayId: tray.id,
      type: "STAGE_ENTER",
      stageId: { notIn: [tray.stageId, ...corridorStages.map((stage) => stage.id)] },
    },
    orderBy: [{ at: "desc" }, { id: "desc" }],
    select: { stageId: true },
  });
  if (!previousEnter?.stageId) return false;
  const previousStage = await db.workflowStage.findUnique({
    where: { id: previousEnter.stageId },
    select: { kind: true },
  });
  return previousStage?.kind === "END";
}

async function assertTrayDeliveryReady(db: DbClient, trayId: string): Promise<void> {
  const tray = await db.productTray.findUnique({
    where: { id: trayId },
    select: { id: true, stageId: true, stage: { select: { kind: true } } },
  });
  if (!tray) {
    throw new DeliveryValidationError(404, "ITEM_NOT_FOUND", `Tray ${trayId} not found.`);
  }
  if (!(await trayIsDeliveryReady(db, tray))) {
    throw new DeliveryValidationError(
      409,
      "STAGE_NOT_FINAL",
      `Tray ${trayId} is not at the packing/packed stage, or was not returned to cold room from packed.`,
    );
  }
}

async function assertBinderDeliveryReady(db: DbClient, binderId: string): Promise<void> {
  const trays = await db.productTray.findMany({
    where: { binderId },
    select: { id: true, stageId: true, stage: { select: { kind: true } } },
  });
  if (trays.length === 0) {
    throw new DeliveryValidationError(409, "STAGE_NOT_FINAL", `Binder ${binderId} has no trays to ship.`);
  }
  for (const tray of trays) {
    if (!(await trayIsDeliveryReady(db, tray))) {
      throw new DeliveryValidationError(
        409,
        "STAGE_NOT_FINAL",
        `Binder ${binderId} contains tray ${tray.id} that is not at packing/packed or returned from packed to cold room.`,
      );
    }
  }
}

/**
 * Resolve a free-form identifier (binder id, lot no, batch no, tray id, or any
 * BINDER/TRAY barcode) to a concrete { binderId, trayId? } pair.
 */
async function resolveItemRef(
  db: DbClient,
  ref: string,
): Promise<{ binderId: string; trayId: string | null }> {
  const token = ref.trim();
  if (!token) {
    throw new DeliveryValidationError(400, "VALIDATION_ERROR", "Empty item reference.");
  }

  // 1) Direct tray id
  const tray = await db.productTray.findUnique({
    where: { id: token },
    select: { id: true, binderId: true },
  });
  if (tray) {
    return { binderId: tray.binderId, trayId: tray.id };
  }

  // 2) Direct binder id
  let binder = await db.binder.findUnique({
    where: { id: token },
    select: { id: true },
  });

  // 3) Lot / batch canonical lookup
  if (!binder) {
    const canonical = token.toLowerCase();
    binder = await db.binder.findFirst({
      where: { OR: [{ lotNoCanonical: canonical }, { batchNoCanonical: canonical }] },
      select: { id: true },
    });
  }

  // 4) Barcode allocation (BINDER or TRAY entity)
  if (!binder) {
    const alloc = await db.barcodeAllocation.findUnique({
      where: { canonicalBarcode: canonicalizeBarcode(token) },
      select: { entityType: true, entityId: true },
    });
    if (alloc?.entityType === "BINDER") {
      binder = await db.binder.findUnique({
        where: { id: alloc.entityId },
        select: { id: true },
      });
    } else if (alloc?.entityType === "TRAY") {
      const t = await db.productTray.findUnique({
        where: { id: alloc.entityId },
        select: { id: true, binderId: true },
      });
      if (t) {
        return { binderId: t.binderId, trayId: t.id };
      }
    }
  }

  if (!binder) {
    throw new DeliveryValidationError(
      404,
      "ITEM_NOT_FOUND",
      `Could not resolve "${token}" to a binder or tray.`,
    );
  }
  return { binderId: binder.id, trayId: null };
}

async function resolveItems(
  db: DbClient,
  items: DeliveryItemInput[],
): Promise<Array<{ binderId: string; trayId: string | null }>> {
  if (!Array.isArray(items) || items.length === 0) {
    throw new DeliveryValidationError(400, "VALIDATION_ERROR", "A delivery requires at least one item.");
  }
  if (items.length > 500) {
    throw new DeliveryValidationError(400, "VALIDATION_ERROR", "Too many items (max 500).");
  }

  const resolved: Array<{ binderId: string; trayId: string | null }> = [];
  const seen = new Set<string>();
  for (const item of items) {
    let pair: { binderId: string; trayId: string | null };
    if (typeof item.ref === "string" && item.ref.trim()) {
      pair = await resolveItemRef(db, item.ref);
    } else if (item.trayId) {
      const t = await db.productTray.findUnique({
        where: { id: item.trayId },
        select: { id: true, binderId: true },
      });
      if (!t) throw new DeliveryValidationError(404, "ITEM_NOT_FOUND", `Tray ${item.trayId} not found.`);
      pair = { binderId: t.binderId, trayId: t.id };
    } else if (item.binderId) {
      const b = await db.binder.findUnique({
        where: { id: item.binderId },
        select: { id: true },
      });
      if (!b) throw new DeliveryValidationError(404, "ITEM_NOT_FOUND", `Binder ${item.binderId} not found.`);
      pair = { binderId: b.id, trayId: null };
    } else {
      throw new DeliveryValidationError(400, "VALIDATION_ERROR", "Each item needs a ref, binderId, or trayId.");
    }

    if (pair.trayId) {
      await assertTrayDeliveryReady(db, pair.trayId);
    } else {
      await assertBinderDeliveryReady(db, pair.binderId);
    }

    const key = `${pair.binderId}|${pair.trayId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    resolved.push(pair);
  }
  return resolved;
}

export async function listDeliveries(
  db: DbClient,
  options: { status?: DeliveryStatusValue; q?: string; limit?: number } = {},
): Promise<DeliveryDto[]> {
  const where: Prisma.DeliveryWhereInput = {
    ...(options.status ? { status: options.status } : {}),
    ...(options.q
      ? {
          OR: [
            { code: { contains: options.q, mode: "insensitive" } },
            { items: { some: { binder: { OR: [
              { lotNo: { contains: options.q, mode: "insensitive" } },
              { batchNo: { contains: options.q, mode: "insensitive" } },
              { productName: { contains: options.q, mode: "insensitive" } },
            ] } } } },
          ],
        }
      : {}),
  };
  const rows = await db.delivery.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: Math.min(options.limit ?? 200, 500),
    include: DELIVERY_INCLUDE,
  });
  return rows.map(toDto);
}

export async function getDelivery(db: DbClient, id: string): Promise<DeliveryDto | null> {
  const row = await db.delivery.findUnique({ where: { id }, include: DELIVERY_INCLUDE });
  return row ? toDto(row) : null;
}

export async function createDelivery(
  tx: Prisma.TransactionClient,
  actor: AuthUserDto,
  input: { code: string; notes?: string | null; items: DeliveryItemInput[] },
): Promise<DeliveryDto> {
  const code = validateCode(input.code);
  const canonical = canonicalizeDeliveryCode(code);
  await assertCodeAvailable(tx, canonical);

  const items = await resolveItems(tx, input.items);
  const notes = typeof input.notes === "string" && input.notes.trim() ? input.notes.trim().slice(0, 2000) : null;

  let delivery: Prisma.DeliveryGetPayload<{ include: typeof DELIVERY_INCLUDE }>;
  try {
    delivery = await tx.delivery.create({
      data: {
        id: `dlv-${randomUUID()}`,
        code,
        codeCanonical: canonical,
        notes,
        createdBy: actor.userId,
        items: {
          create: items.map((item) => ({
            id: `dli-${randomUUID()}`,
            binderId: item.binderId,
            trayId: item.trayId,
            itemKey: `${item.binderId}|${item.trayId ?? ""}`,
          })),
        },
      },
      include: DELIVERY_INCLUDE,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new DeliveryValidationError(
        409,
        "DELIVERY_ITEM_TAKEN",
        "One or more items are already part of this delivery.",
      );
    }
    throw error;
  }

  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "DELIVERY_CREATED",
    entityType: "DELIVERY",
    entityId: delivery.id,
    newValue: {
      code: delivery.code,
      status: delivery.status,
      itemCount: items.length,
      items: items.map((i) => ({ binderId: i.binderId, trayId: i.trayId })),
    } as Prisma.InputJsonValue,
    reason: "Delivery shipment created",
  });

  return toDto(delivery);
}

export async function updateDelivery(
  tx: Prisma.TransactionClient,
  actor: AuthUserDto,
  id: string,
  input: {
    code?: string;
    status?: DeliveryStatusValue;
    notes?: string | null;
    reason: string;
    expectedVersion?: number;
  },
): Promise<DeliveryDto> {
  const reason = input.reason.trim();
  if (reason.length < 5 || reason.length > 2000) {
    throw new DeliveryValidationError(400, "VALIDATION_ERROR", "A reason of at least five characters is required.");
  }

  // Lock the row for the duration of the transaction.
  const locked = await tx.$queryRaw<Array<{ id: string; version: number }>>`
    SELECT id, version FROM "Delivery" WHERE id = ${id} FOR UPDATE
  `;
  if (locked.length === 0) {
    throw new DeliveryValidationError(404, "NOT_FOUND", "Delivery not found.");
  }
  if (input.expectedVersion !== undefined && locked[0].version !== input.expectedVersion) {
    throw new DeliveryValidationError(409, "VERSION_CONFLICT", "Delivery was modified by someone else. Reload and retry.");
  }

  const current = await tx.delivery.findUniqueOrThrow({ where: { id } });
  const changes: Record<string, { old: unknown; new: unknown }> = {};

  const data: Prisma.DeliveryUpdateInput = {};
  if (input.code !== undefined) {
    const code = validateCode(input.code);
    const canonical = canonicalizeDeliveryCode(code);
    if (canonical !== current.codeCanonical) {
      await assertCodeAvailable(tx, canonical, id);
      data.code = code;
      data.codeCanonical = canonical;
      changes.code = { old: current.code, new: code };
    }
  }
  if (input.status !== undefined && input.status !== current.status) {
    if (input.status !== "ACTIVE" && input.status !== "RETURNED") {
      throw new DeliveryValidationError(400, "VALIDATION_ERROR", "Status must be ACTIVE or RETURNED.");
    }
    data.status = input.status;
    changes.status = { old: current.status, new: input.status };
  }
  if (input.notes !== undefined) {
    const notes = input.notes === null ? null : input.notes.trim().slice(0, 2000) || null;
    if (notes !== current.notes) {
      data.notes = notes;
      changes.notes = { old: current.notes, new: notes };
    }
  }

  if (Object.keys(changes).length === 0) {
    const existing = await tx.delivery.findUniqueOrThrow({ where: { id }, include: DELIVERY_INCLUDE });
    return toDto(existing);
  }

  const updated = await tx.delivery.update({
    where: { id },
    data: { ...data, version: { increment: 1 } },
    include: DELIVERY_INCLUDE,
  });

  for (const [field, change] of Object.entries(changes)) {
    await appendAuthAudit(tx, {
      actorUserId: actor.userId,
      actorFullName: actor.fullName,
      action: "DELIVERY_UPDATED",
      entityType: "DELIVERY",
      entityId: id,
      field,
      oldValue: change.old as Prisma.InputJsonValue,
      newValue: change.new as Prisma.InputJsonValue,
      reason,
    });
  }

  return toDto(updated);
}
