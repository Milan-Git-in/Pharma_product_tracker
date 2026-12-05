import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../../../lib/auth/require-session";
import { getSnapshot, verifySnapshotPayload, type SnapshotPayload } from "../../../../../../lib/backups";
import { prisma } from "../../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: { id: string } };

/** Snapshot metadata plus on-demand checksum verification (payload never leaves the server). */
export async function GET(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const auth = await requireSession(request, "backup.manage");
  if (!auth.ok) return auth.response;

  const row = await getSnapshot(prisma, params.id);
  if (!row) {
    return NextResponse.json(
      { ok: false, error: { code: "NOT_FOUND", message: `Backup snapshot ${params.id} was not found.` } },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  const verified = verifySnapshotPayload(row.payload as unknown as SnapshotPayload, row.checksum);
  return NextResponse.json(
    {
      ok: true,
      data: {
        id: row.id,
        at: row.at.toISOString(),
        type: row.type,
        counts: row.counts,
        checksum: row.checksum,
        verified,
        createdByUserId: row.createdByUserId,
        createdAt: row.createdAt.toISOString(),
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
