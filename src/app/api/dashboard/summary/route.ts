import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../../lib/auth/require-session";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FEED_LIMIT = 15;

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
      orderBy: [{ at: "desc" }, { id: "desc" }],
      take: FEED_LIMIT,
      select: {
        id: true,
        type: true,
        remarks: true,
        at: true,
        actorUserId: true,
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
  ]);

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
        recentEvents: recentEvents.map((event) => ({
          id: event.id,
          type: event.type,
          remarks: event.remarks,
          at: event.at.toISOString(),
          by: event.actorUserId,
          actorName: event.actor.fullName,
          productName: event.binder.productName,
          lotNo: event.binder.lotNo,
          batchNo: event.binder.batchNo,
        })),
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
