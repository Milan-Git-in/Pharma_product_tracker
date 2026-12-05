import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../../lib/auth/require-session";
import { hasAuthPermission } from "../../../../../lib/auth/user";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lightweight personnel list for report "person" filters (URS URPT). */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  if (!hasAuthPermission(auth.session.user, "report.view")) {
    return NextResponse.json(
      { ok: false, error: { code: "FORBIDDEN", message: "report.view permission is required." } },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const users = await prisma.appUser.findMany({
    where: { status: "ACTIVE" },
    select: { userId: true, fullName: true, departmentId: true },
    orderBy: { userIdCanonical: "asc" },
    take: 10_000,
  });

  return NextResponse.json(
    { ok: true, data: { persons: users } },
    { headers: { "Cache-Control": "no-store" } },
  );
}
