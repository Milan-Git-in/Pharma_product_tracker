import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../../lib/auth/require-session";
import { getBinderDetailBootstrap } from "../../../../../lib/binders/binders";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request, "binder.view");
  if (!auth.ok) return auth.response;

  const binderId = request.nextUrl.searchParams.get("binderId")?.trim() || undefined;
  const data = await getBinderDetailBootstrap(prisma, binderId);
  return NextResponse.json({ ok: true, data }, {
    headers: { "Cache-Control": "no-store" },
  });
}
