import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../lib/auth/require-session";
import { getEquipmentList } from "../../../../lib/binders/binders";
import { prisma } from "../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const data = await getEquipmentList(prisma);
  return NextResponse.json({ ok: true, data }, {
    headers: { "Cache-Control": "no-store" },
  });
}
