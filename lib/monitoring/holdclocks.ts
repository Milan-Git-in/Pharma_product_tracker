import { Prisma, PrismaClient } from "@prisma/client";
import {
  computeTrayClocks,
  type ComputedHoldClock,
  type HoldClockBinderInfo,
} from "../../src/domain/holdtime";
import type { Alert, HoldLevel, HoldRule, MovementEvent } from "../../src/domain/types";
import { getHoldRules, getWorkflowStages } from "../config/workflow";

type DbClient = PrismaClient | Prisma.TransactionClient;

const MAX_TRAY_ROWS = 20_000;
const MAX_EVENT_ROWS = 50_000;

/**
 * Active hold rules minus any rule that opens a clock on entering a
 * STORAGE-kind stage. Storage is where trays legitimately dwell, so
 * time-in-storage is never a hold-clock violation; rules measuring
 * time until storage or outside it are unaffected.
 */
async function effectiveHoldRules(db: DbClient): Promise<HoldRule[]> {
  const [rules, { stages }] = await Promise.all([getHoldRules(db), getWorkflowStages(db)]);
  const storageIds = new Set(stages.filter((s) => s.kind === "STORAGE").map((s) => s.id));
  return rules.filter((rule) => {
    if (!rule.active || rule.limitMinutes <= 0) return false;
    const m = /^STAGE_ENTER:(.+)$/.exec(rule.startTrigger);
    return !(m && storageIds.has(m[1]));
  });
}

export interface HoldClockComputation {
  clocks: ComputedHoldClock[];
  truncated: boolean;
}

/**
 * Derive every hold clock (SPEC R3) from immutable movement events.
 * `departmentId` scopes results for HOD users (SPEC R7).
 */
export async function computeAllHoldClocks(
  db: DbClient,
  options: { departmentId?: string; now?: Date } = {},
): Promise<HoldClockComputation> {
  const nowMs = (options.now ?? new Date()).getTime();
  const [activeRules, trayRows] = await Promise.all([
    effectiveHoldRules(db),
    db.productTray.findMany({
      where: options.departmentId
        ? { binder: { departmentId: options.departmentId } }
        : undefined,
      select: {
        id: true,
        binderId: true,
        stageId: true,
        binder: {
          select: { productName: true, lotNo: true, batchNo: true, departmentId: true, holdLimitMinutes: true },
        },
      },
      orderBy: { id: "asc" },
      take: MAX_TRAY_ROWS + 1,
    }),
  ]);

  const truncated = trayRows.length > MAX_TRAY_ROWS;
  const trays = trayRows.slice(0, MAX_TRAY_ROWS);
  if (trays.length === 0 || activeRules.length === 0) {
    return { clocks: [], truncated };
  }

  const trayIds = trays.map((tray) => tray.id);
  const eventRows = await db.movementEvent.findMany({
    where: { trayId: { in: trayIds } },
    orderBy: [{ at: "asc" }, { id: "asc" }],
    take: MAX_EVENT_ROWS + 1,
    select: {
      id: true,
      binderId: true,
      trayId: true,
      type: true,
      stageId: true,
      remarks: true,
      at: true,
      actorUserId: true,
      durationMs: true,
    },
  });
  const eventsTruncated = eventRows.length > MAX_EVENT_ROWS;
  const boundedEvents = eventRows.slice(0, MAX_EVENT_ROWS);

  const eventsByTray = new Map<string, MovementEvent[]>();
  for (const row of boundedEvents) {
    if (!row.trayId) continue;
    const event: MovementEvent = {
      id: row.id,
      binderId: row.binderId,
      trayId: row.trayId,
      type: row.type,
      ...(row.stageId ? { stageId: row.stageId } : {}),
      remarks: row.remarks,
      at: row.at.toISOString(),
      by: row.actorUserId,
      ...(row.durationMs !== null ? { durationMs: Number(row.durationMs) } : {}),
    };
    const list = eventsByTray.get(row.trayId);
    if (list) list.push(event);
    else eventsByTray.set(row.trayId, [event]);
  }

  const binderInfo = new Map<string, HoldClockBinderInfo>();
  const clocks: ComputedHoldClock[] = [];
  for (const tray of trays) {
    if (!binderInfo.has(tray.binderId)) {
      binderInfo.set(tray.binderId, {
        productName: tray.binder.productName,
        lotNo: tray.binder.lotNo,
        batchNo: tray.binder.batchNo,
        departmentId: tray.binder.departmentId,
        holdLimitMinutes: tray.binder.holdLimitMinutes,
      });
    }
    const trayEvents = eventsByTray.get(tray.id) ?? [];
    clocks.push(
      ...computeTrayClocks(
        tray,
        trayEvents,
        activeRules,
        binderInfo.get(tray.binderId),
        nowMs,
      ),
    );
  }

  return { clocks, truncated: truncated || eventsTruncated };
}

function alertLevelReachedAt(clock: ComputedHoldClock): number {
  const thresholdMs =
    clock.level === "EXCEEDED"
      ? clock.limitMs
      : (clock.limitMs * clock.warnAtPercent) / 100;
  return Date.parse(clock.startedAt) + thresholdMs;
}

/**
 * Derive the alert list (SPEC R3): one alert per WARNING/EXCEEDED level per
 * clock, joined with persisted acknowledgements.
 */
export async function getAlerts(
  db: DbClient,
  options: { departmentId?: string } = {},
): Promise<{ alerts: Alert[]; truncated: boolean }> {
  const { clocks, truncated } = await computeAllHoldClocks(db, options);
  const alertClocks = clocks.filter(
    (clock) => clock.level === "WARNING" || clock.level === "EXCEEDED",
  );
  if (alertClocks.length === 0) {
    return { alerts: [], truncated };
  }

  const acks = await db.alertAck.findMany({
    where: { clockKey: { in: alertClocks.map((clock) => clock.clockKey) } },
  });
  const ackByKey = new Map(acks.map((ack) => [ack.clockKey, ack]));

  const alerts: Alert[] = alertClocks.map((clock) => {
    const ack = ackByKey.get(clock.clockKey);
    return {
      id: clock.clockKey,
      binderId: clock.binderId,
      trayId: clock.trayId,
      ruleId: clock.ruleId,
      level: clock.level as HoldLevel,
      raisedAt: new Date(alertLevelReachedAt(clock)).toISOString(),
      startedAt: clock.startedAt,
      ...(clock.stoppedAt ? { stoppedAt: clock.stoppedAt } : {}),
      elapsedMs: clock.elapsedMs,
      limitMs: clock.limitMs,
      percent: clock.percent,
      ruleName: clock.ruleName,
      ...(ack
        ? {
            ackBy: ack.ackBy,
            ackAt: ack.ackAt.toISOString(),
            ackRemarks: ack.ackRemarks,
          }
        : {}),
    };
  });

  alerts.sort((a, b) => {
    const severity = (level: HoldLevel) => (level === "EXCEEDED" ? 0 : 1);
    const diff = severity(a.level) - severity(b.level);
    return diff !== 0 ? diff : Date.parse(b.raisedAt) - Date.parse(a.raisedAt);
  });

  return { alerts, truncated };
}

/** Parse a clock key produced by `clockKeyFor` (trayId|ruleId|startedAtMs). */
export function parseClockKey(
  clockKey: string,
): { trayId: string; ruleId: string; startedAtMs: number } | null {
  const separator = clockKey.lastIndexOf("|");
  if (separator <= 0) return null;
  const trayId = clockKey.slice(0, separator);
  const rest = clockKey.slice(separator + 1);
  const second = rest.lastIndexOf("|");
  if (second <= 0) return null;
  const ruleId = rest.slice(0, second);
  const startedAtMs = Number(rest.slice(second + 1));
  if (!trayId || !ruleId || !Number.isFinite(startedAtMs)) return null;
  return { trayId, ruleId, startedAtMs };
}

/** Recompute clocks for a single tray — cheap enough for ack validation. */
export async function findClockForTray(
  db: DbClient,
  trayId: string,
  ruleId: string,
  startedAtMs: number,
  now = new Date(),
): Promise<ComputedHoldClock | null> {
  const [tray, rules, eventRows] = await Promise.all([
    db.productTray.findUnique({
      where: { id: trayId },
      select: {
        id: true,
        binderId: true,
        stageId: true,
        binder: {
          select: { productName: true, lotNo: true, batchNo: true, departmentId: true, holdLimitMinutes: true },
        },
      },
    }),
    effectiveHoldRules(db),
    db.movementEvent.findMany({
      where: { trayId },
      orderBy: [{ at: "asc" }, { id: "asc" }],
      take: MAX_EVENT_ROWS,
      select: {
        id: true,
        binderId: true,
        trayId: true,
        type: true,
        stageId: true,
        remarks: true,
        at: true,
        actorUserId: true,
        durationMs: true,
      },
    }),
  ]);
  if (!tray) return null;

  const events: MovementEvent[] = eventRows.map((row) => ({
    id: row.id,
    binderId: row.binderId,
    ...(row.trayId ? { trayId: row.trayId } : {}),
    type: row.type,
    ...(row.stageId ? { stageId: row.stageId } : {}),
    remarks: row.remarks,
    at: row.at.toISOString(),
    by: row.actorUserId,
    ...(row.durationMs !== null ? { durationMs: Number(row.durationMs) } : {}),
  }));

  const binder: HoldClockBinderInfo = {
    productName: tray.binder.productName,
    lotNo: tray.binder.lotNo,
    batchNo: tray.binder.batchNo,
    departmentId: tray.binder.departmentId,
    holdLimitMinutes: tray.binder.holdLimitMinutes,
  };
  const clocks = computeTrayClocks(
    tray,
    events,
    rules,
    binder,
    now.getTime(),
  );
  return clocks.find((clock) => clock.clockKey === `${trayId}|${ruleId}|${startedAtMs}`) ?? null;
}
