import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { requireSession } from "../../../../../lib/auth/require-session";
import {
  autoSnapshotIntervalMs,
  createSnapshot,
  listSnapshots,
} from "../../../../../lib/backups";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lazily maintain the auto-snapshot cadence (SPEC R12). */
async function maybeAutoSnapshot(): Promise<void> {
  const intervalMs = autoSnapshotIntervalMs();
  const latest = await prisma.backupSnapshot.findFirst({
    where: { type: "AUTO" },
    orderBy: { at: "desc" },
    select: { at: true },
  });
  if (latest && Date.now() - latest.at.getTime() < intervalMs) return;
  await createSnapshot(prisma, "AUTO", null);
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request, "backup.manage");
  if (!auth.ok) return auth.response;

  await maybeAutoSnapshot().catch(() => undefined);
  const snapshots = await listSnapshots(prisma, 100);
  return NextResponse.json(
    { ok: true, data: { snapshots, autoIntervalMinutes: autoSnapshotIntervalMs() / 60_000 } },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "backup.manage");
  if (!guard.ok) return guard.response;

  const result = await runIdempotentMutation(
    guard.context,
    "backup.create",
    {},
    async (tx) => {
      const snapshot = await createSnapshot(tx, "MANUAL", guard.context.actor.userId);
      const { payload: _payload, ...meta } = snapshot;
      return { status: 201, body: meta as never };
    },
  );

  return result instanceof NextResponse ? result : mutationResponse(result);
}
