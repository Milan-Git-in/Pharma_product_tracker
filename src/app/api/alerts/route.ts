import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../lib/auth/require-session";
import { getAlerts } from "../../../../lib/monitoring/holdclocks";
import { prisma } from "../../../../lib/prisma";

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

  const { alerts, truncated } = await getAlerts(prisma, { departmentId });
  return NextResponse.json(
    { ok: true, data: { alerts, truncated, generatedAt: new Date().toISOString() } },
    { headers: { "Cache-Control": "no-store" } },
  );
}
