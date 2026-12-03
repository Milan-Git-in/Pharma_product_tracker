import { NextRequest, NextResponse } from "next/server";
import { verifyAuditChain } from "../../../../../../lib/auth/audit-verification";
import { requireSession } from "../../../../../../lib/auth/require-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request, "audit.view");
  if (!auth.ok) {
    return auth.response;
  }

  const result = await verifyAuditChain();
  return NextResponse.json(
    result.valid
      ? { ok: true, data: result }
      : { ok: false, error: { code: "AUDIT_CHAIN_INVALID", message: "Audit-chain verification failed." }, data: result },
    { status: result.valid ? 200 : 409, headers: { "Cache-Control": "no-store" } },
  );
}
