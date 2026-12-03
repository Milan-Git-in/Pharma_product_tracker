import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../../lib/auth/require-session";
import { getStorageHierarchy } from "../../../../../lib/masters/masters";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const data = await getStorageHierarchy(prisma);
  return NextResponse.json({ ok: true, data }, {
    headers: { "Cache-Control": "no-store" },
  });
}
