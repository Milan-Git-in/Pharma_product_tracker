import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../../lib/auth/require-session";
import { prisma } from "../../../../../lib/prisma";
import { computeAllHoldClocks } from "../../../../../lib/monitoring/holdclocks";
import type { HoldLevel } from "../../../../../src/domain/types";

const worstOf = (levels: HoldLevel[]): HoldLevel =>
  levels.includes("EXCEEDED") ? "EXCEEDED" : levels.includes("WARNING") ? "WARNING" : "OK";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FEED_LIMIT = 50;
const LEVEL_RANK: Record<HoldLevel, number> = { OK: 0, WARNING: 1, EXCEEDED: 2 };
const KIND_ROOM_ORDER: Record<string, number> = { START: 0, STORAGE: 1, PROCESS: 2, CORRIDOR: 3, END: 4 };

/**
 * GET /api/dashboard/summary — single-glance operational snapshot for the
 * initiator floor board: inventory split (cold room vs outside), open cold-room
 * excursions, today's movement counts, and the latest chain-of-custody events.
 * Read-only aggregate; hold-clock detail stays on the movement-hold-time report.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const actorFilter = request.nextUrl.searchParams.get("by")?.trim() || undefined;

  const [
    batchCount,
    trayCount,
    coldRoomTrayCount,
    openExcursions,
    movementsToday,
    movementMix,
    recentEvents,
    hourlyMovements,
    outsideTodayRows,
    trayRows,
    clockComputation,
  ] = await Promise.all([
    prisma.binder.count(),
    prisma.productTray.count(),
    prisma.productTray.count({
      where: { location: { code: { startsWith: "CR-" } } },
    }),
    prisma.coldRoomExcursion.findMany({
      where: { endedAt: null },
      orderBy: { startedAt: "asc" },
      include: {
        tray: {
          select: {
            id: true,
            trayNumber: true,
            binder: {
              select: { id: true, productName: true, lotNo: true, batchNo: true },
            },
          },
        },
        startEvent: {
          select: {
            actorUserId: true,
            remarks: true,
            actor: { select: { fullName: true } },
          },
        },
      },
    }),
    prisma.movementEvent.count({ where: { at: { gte: dayStart } } }),
    prisma.movementEvent.groupBy({
      by: ["type"],
      where: { at: { gte: dayStart } },
      _count: { _all: true },
    }),
    prisma.movementEvent.findMany({
      where: actorFilter ? { actorUserId: actorFilter } : undefined,
      orderBy: [{ at: "desc" }, { id: "desc" }],
      take: FEED_LIMIT,
      select: {
        id: true,
        type: true,
        remarks: true,
        at: true,
        actorUserId: true,
        trayId: true,
        fromSnapshot: true,
        toSnapshot: true,
        locationName: true,
        actor: { select: { fullName: true } },
        binder: { select: { productName: true, lotNo: true, batchNo: true } },
      },
    }),
    prisma.$queryRaw<{ hour: Date; count: bigint }[]>`
      SELECT date_trunc('hour', "at") AS hour, COUNT(*)::bigint AS count
      FROM "MovementEvent"
      WHERE "at" >= ${dayStart}
      GROUP BY 1
      ORDER BY 1
    `,
    prisma.$queryRaw<{ excursion_count: bigint; outside_ms: number | null }[]>`
      SELECT COUNT(*)::bigint AS excursion_count,
             COALESCE(SUM(EXTRACT(EPOCH FROM (
               LEAST(COALESCE("endedAt", now()), now()) - GREATEST("startedAt", ${dayStart})
             )) * 1000), 0)::float AS outside_ms
      FROM "ColdRoomExcursion"
      WHERE "startedAt" < now()
        AND COALESCE("endedAt", now()) > ${dayStart}
    `,
    prisma.productTray.findMany({
      select: {
        id: true,
        stageId: true,
        locationId: true,
        stage: { select: { id: true, name: true, kind: true, order: true } },
        location: { select: { id: true, name: true, code: true, type: true } },
      },
    }),
    computeAllHoldClocks(prisma),
  ]);

  // ── Room occupancy: group trays into physical/logical zones ──
  // STORAGE-kind stages split by actual location (CR-01, CR-02…); every other
  // stage maps to a single room named after the stage.
  const trayRoomKey = new Map<string, string>();
  const roomMap = new Map<
    string,
    { key: string; label: string; kindRank: number; stageOrder: number; count: number; levels: HoldLevel[] }
  >();
  for (const tray of trayRows) {
    const isStorage = tray.stage?.kind === "STORAGE";
    const key = isStorage ? `loc:${tray.locationId ?? "unassigned"}` : `stage:${tray.stageId}`;
    trayRoomKey.set(tray.id, key);
    let room = roomMap.get(key);
    if (!room) {
      room = {
        key,
        label: isStorage
          ? tray.location?.name ?? "Cold storage — unassigned"
          : tray.stage?.name ?? tray.stageId,
        kindRank: KIND_ROOM_ORDER[tray.stage?.kind ?? "PROCESS"] ?? 2,
        stageOrder: tray.stage?.order ?? 99,
        count: 0,
        levels: [],
      };
      roomMap.set(key, room);
    }
    room.count += 1;
  }

  // Worst OPEN-clock level per room and per stage (live floor health).
  const stageLevels = new Map<string, HoldLevel[]>();
  for (const clock of clockComputation.clocks) {
    if (!clock.open) continue;
    const roomKey = trayRoomKey.get(clock.trayId);
    if (roomKey) roomMap.get(roomKey)?.levels.push(clock.level);
    if (clock.stageId) {
      const list = stageLevels.get(clock.stageId) ?? [];
      list.push(clock.level);
      stageLevels.set(clock.stageId, list);
    }
  }
  const rooms = Array.from(roomMap.values())
    .map((room) => ({
      key: room.key,
      label: room.label,
      count: room.count,
      level: worstOf(room.levels),
    }))
    .sort((a, b) => {
      const ra = roomMap.get(a.key)!;
      const rb = roomMap.get(b.key)!;
      return ra.kindRank - rb.kindRank || ra.stageOrder - rb.stageOrder || a.label.localeCompare(b.label);
    });
  const stageHealth = Object.fromEntries(
    Array.from(stageLevels.entries()).map(([stageId, levels]) => [
      stageId,
      worstOf(levels),
    ]),
  );

  // Hold-clock distribution per timeframe (all clocks started in window).
  const nowMs = Date.now();
  const weekMs = 7 * 86_400_000;
  const monthMs = 30 * 86_400_000;
  const emptyBucket = () => ({ OK: 0, WARNING: 0, EXCEEDED: 0, total: 0 });
  const holdClockBuckets = {
    daily: emptyBucket(),
    weekly: emptyBucket(),
    monthly: emptyBucket(),
    tillDate: emptyBucket(),
  };
  for (const clock of clockComputation.clocks) {
    const startedMs = Date.parse(clock.startedAt);
    if (Number.isNaN(startedMs)) continue;
    const windows: Array<keyof typeof holdClockBuckets> = [];
    if (startedMs >= dayStart.getTime()) windows.push("daily", "weekly", "monthly", "tillDate");
    else if (startedMs >= nowMs - monthMs) windows.push("monthly", "tillDate");
    else if (startedMs >= nowMs - weekMs) windows.push("weekly", "tillDate");
    else windows.push("tillDate");
    for (const w of windows) {
      holdClockBuckets[w][clock.level] += 1;
      holdClockBuckets[w].total += 1;
    }
  }

  return NextResponse.json(
    {
      ok: true,
      data: {
        generatedAt: new Date().toISOString(),
        totals: {
          batches: batchCount,
          trays: trayCount,
          traysInColdRooms: coldRoomTrayCount,
          traysOutsideColdRooms: openExcursions.length,
          openExcursions: openExcursions.length,
          movementsToday,
        },
        openExcursions: openExcursions.map((excursion) => ({
          id: excursion.id,
          trayId: excursion.trayId,
          trayNumber: excursion.tray.trayNumber,
          binderId: excursion.tray.binder.id,
          productName: excursion.tray.binder.productName,
          lotNo: excursion.tray.binder.lotNo,
          batchNo: excursion.tray.binder.batchNo,
          startedAt: excursion.startedAt.toISOString(),
          startedBy: excursion.startEvent.actorUserId,
          startedByName: excursion.startEvent.actor.fullName,
          remarks: excursion.startEvent.remarks,
        })),
        movementMixToday: movementMix.map((row) => ({
          type: row.type,
          count: row._count._all,
        })),
        hourlyMovements: hourlyMovements.map((row) => ({
          hour: row.hour.toISOString(),
          count: Number(row.count),
        })),
        timeOutsideToday: {
          excursionCount: Number(outsideTodayRows[0]?.excursion_count ?? 0),
          totalMs: Number(outsideTodayRows[0]?.outside_ms ?? 0),
        },
        rooms,
        stageHealth,
        holdClockBuckets,
        recentEvents: recentEvents.map((event) => ({
          id: event.id,
          type: event.type,
          remarks: event.remarks,
          at: event.at.toISOString(),
          by: event.actorUserId,
          actorName: event.actor.fullName,
          trayId: event.trayId,
          transition:
            event.fromSnapshot && event.toSnapshot
              ? `${event.fromSnapshot} → ${event.toSnapshot}`
              : event.toSnapshot ?? event.fromSnapshot ?? "",
          locationName: event.locationName ?? "",
          productName: event.binder.productName,
          lotNo: event.binder.lotNo,
          batchNo: event.binder.batchNo,
        })),
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
