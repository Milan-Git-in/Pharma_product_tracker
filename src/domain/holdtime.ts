/**
 * Hold-Time Clock Engine (SPEC R3)
 * Pure, isomorphic logic shared by the API (lib/monitoring) and client pages.
 * Clocks are derived from immutable MovementEvents — never stored.
 *
 * For each active HoldRule and each tray, the clock starts at the first
 * start-trigger event and stops at the next stop-trigger event. Every
 * start->stop pair is a clock; open clocks have no stop event yet.
 */

import type {
  HoldLevel,
  HoldRule,
  MovementEvent,
  MovementType,
  ProductTray,
} from "./types";

export interface ComputedHoldClock {
  trayId: string;
  binderId: string;
  ruleId: string;
  ruleName: string;
  stageId?: string;
  startedAt: string;
  stoppedAt?: string;
  elapsedMs: number;
  limitMs: number;
  warnAtPercent: number;
  /** True when the binder's per-batch holdLimitMinutes replaced the rule limit. */
  limitOverridden?: boolean;
  percent: number;
  level: HoldLevel;
  open: boolean;
  /** Stable identity used for alert acknowledgement. */
  clockKey: string;
  productName?: string;
  lotNo?: string;
  batchNo?: string;
}

export interface HoldClockBinderInfo {
  productName: string;
  lotNo: string;
  batchNo: string;
  departmentId: string;
  /** Per-batch hold limit override in minutes; replaces rule.limitMinutes when > 0. */
  holdLimitMinutes?: number | null;
}

const STAGE_PREFIXES = ["STAGE_ENTER:", "STAGE_EXIT:"] as const;

export function triggerMatches(
  trigger: string,
  event: Pick<MovementEvent, "type" | "stageId">,
): boolean {
  for (const prefix of STAGE_PREFIXES) {
    if (trigger.startsWith(prefix)) {
      return event.type === (prefix === "STAGE_ENTER:" ? "STAGE_ENTER" : "STAGE_EXIT") &&
        event.stageId === trigger.slice(prefix.length);
    }
  }
  return event.type === (trigger as MovementType);
}

export function clockKeyFor(trayId: string, ruleId: string, startedAtMs: number): string {
  return `${trayId}|${ruleId}|${startedAtMs}`;
}

function levelFor(elapsedMs: number, limitMs: number, warnAtPercent: number): HoldLevel {
  if (elapsedMs >= limitMs) return "EXCEEDED";
  if ((elapsedMs / limitMs) * 100 >= warnAtPercent) return "WARNING";
  return "OK";
}

/**
 * Compute every hold clock for one tray.
 * `events` must be sorted ascending by `at` (ties broken by id).
 * `nowMs` is the evaluation instant (server time).
 */
export function computeTrayClocks(
  tray: Pick<ProductTray, "id" | "binderId" | "stageId">,
  events: MovementEvent[],
  rules: HoldRule[],
  binder: HoldClockBinderInfo | undefined,
  nowMs: number,
): ComputedHoldClock[] {
  const clocks: ComputedHoldClock[] = [];

  for (const rule of rules) {
    if (!rule.active || rule.limitMinutes <= 0) continue;
    if (rule.productFilter && binder) {
      const filter = rule.productFilter.trim().toLowerCase();
      if (filter && !binder.productName.toLowerCase().includes(filter)) continue;
    }

    // Walk events once: each start trigger opens a clock, each stop trigger
    // closes the most recent open clock for this rule.
    const open: Array<{ startedAtMs: number; startedAt: string; stageId?: string }> = [];
    const closed: Array<{ startedAtMs: number; startedAt: string; stoppedAtMs: number; stoppedAt: string; stageId?: string }> = [];

    const ordered = [...events].sort((a, b) => {
      const diff = Date.parse(a.at) - Date.parse(b.at);
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });

    for (const event of ordered) {
      const atMs = Date.parse(event.at);
      if (Number.isNaN(atMs)) continue;
      if (triggerMatches(rule.startTrigger, event)) {
        open.push({
          startedAtMs: atMs,
          startedAt: event.at,
          ...(event.stageId ? { stageId: event.stageId } : {}),
        });
      } else if (open.length > 0 && triggerMatches(rule.stopTrigger, event)) {
        const start = open.shift()!;
        closed.push({
          ...start,
          stoppedAtMs: atMs,
          stoppedAt: event.at,
        });
      }
    }

    const overrideMinutes =
      binder?.holdLimitMinutes !== null && binder?.holdLimitMinutes !== undefined && binder.holdLimitMinutes > 0
        ? binder.holdLimitMinutes
        : null;
    const effectiveLimitMinutes = overrideMinutes ?? rule.limitMinutes;
    const limitMs = effectiveLimitMinutes * 60_000;
    const emit = (
      startedAtMs: number,
      startedAt: string,
      stoppedAtMs: number | undefined,
      stoppedAt: string | undefined,
      stageId: string | undefined,
    ) => {
      const endMs = stoppedAtMs ?? nowMs;
      const elapsedMs = Math.max(0, endMs - startedAtMs);
      clocks.push({
        trayId: tray.id,
        binderId: tray.binderId,
        ruleId: rule.id,
        ruleName: rule.name,
        ...(stageId ? { stageId } : {}),
        startedAt,
        ...(stoppedAt ? { stoppedAt } : {}),
        elapsedMs,
        limitMs,
        warnAtPercent: rule.warnAtPercent,
        ...(overrideMinutes !== null ? { limitOverridden: true } : {}),
        percent: limitMs > 0 ? (elapsedMs / limitMs) * 100 : 0,
        level: levelFor(elapsedMs, limitMs, rule.warnAtPercent),
        open: stoppedAtMs === undefined,
        clockKey: clockKeyFor(tray.id, rule.id, startedAtMs),
        ...(binder ? { productName: binder.productName, lotNo: binder.lotNo, batchNo: binder.batchNo } : {}),
      });
    };

    for (const c of closed) emit(c.startedAtMs, c.startedAt, c.stoppedAtMs, c.stoppedAt, c.stageId);
    for (const o of open) emit(o.startedAtMs, o.startedAt, undefined, undefined, o.stageId);
  }

  return clocks;
}

/** Worst (most severe) level across a set of clocks. */
export function worstLevel(clocks: ComputedHoldClock[]): HoldLevel {
  if (clocks.some((c) => c.level === "EXCEEDED")) return "EXCEEDED";
  if (clocks.some((c) => c.level === "WARNING")) return "WARNING";
  return clocks.length > 0 ? "OK" : "OK";
}
