import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../../lib/auth/require-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Server-authoritative time used by hold clocks, lock screens, and audit. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const now = new Date();
  return NextResponse.json(
    {
      ok: true,
      data: {
        now: now.toISOString(),
        nowMs: now.getTime(),
        timezone: "UTC",
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
