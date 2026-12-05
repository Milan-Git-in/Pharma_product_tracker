import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../../../lib/auth/require-session";
import { getBinderSignatures, getBinderSignRouteStatus } from "../../../../../../lib/signatures";
import { prisma } from "../../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } },
): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const [signatures, route] = await Promise.all([
    getBinderSignatures(prisma, params.id),
    getBinderSignRouteStatus(prisma, params.id),
  ]);
  return NextResponse.json(
    { ok: true, data: { signatures, route } },
    { headers: { "Cache-Control": "no-store" } },
  );
}
