import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../../lib/auth/require-session";
import { getPendingSignatures } from "../../../../../lib/signatures";
import { prisma } from "../../../../../lib/prisma";


export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const actor = auth.session.user;
  const departmentId =
    actor.roles.includes("HOD") && !actor.roles.includes("ADMIN")
      ? actor.departmentId
      : undefined;

  const items = await getPendingSignatures(prisma, { departmentId });
  return NextResponse.json(
    { ok: true, data: { items, generatedAt: new Date().toISOString() } },
    { headers: { "Cache-Control": "no-store" } },
  );
}
