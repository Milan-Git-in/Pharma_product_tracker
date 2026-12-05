import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../../lib/auth/require-session";
import { prisma } from "../../../../../lib/prisma";
import { listSnapshots } from "../../../../../lib/backups";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lightweight health/status payload for the System Status screen (SPEC ops). */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const started = Date.now();
  let database: "UP" | "DOWN" = "UP";
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    database = "DOWN";
  }
  const dbLatencyMs = Date.now() - started;

  const latestSnapshot = await listSnapshots(prisma, 1).catch(() => []);

  const now = new Date();
  return NextResponse.json(
    {
      ok: true,
      data: {
        serverTime: now.toISOString(),
        uptimeSeconds: Math.floor(process.uptime()),
        nodeVersion: process.version,
        environment: process.env.NODE_ENV ?? "development",
        database: { status: database, latencyMs: dbLatencyMs },
        backups: {
          latestAt: latestSnapshot[0]?.at ?? null,
          latestType: latestSnapshot[0]?.type ?? null,
        },
        checkedAt: now.toISOString(),
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
