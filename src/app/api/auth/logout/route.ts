import { NextRequest, NextResponse } from "next/server";
import { IdempotencyConflictError, withIdempotency } from "../../../../../lib/db/idempotency";
import { appendAuthAudit } from "../../../../../lib/auth/audit";
import {
  CSRF_COOKIE,
  SESSION_COOKIE,
  clearAuthCookies,
  csrfIsValid,
  getAuthConfig,
  hashRequest,
  hashSessionToken,
  hasSameOrigin,
  readIdempotencyKey,
} from "../../../../../lib/auth/config";
import { authUserInclude } from "../../../../../lib/auth/user";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function errorResponse(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ ok: false, error: { code, message } }, { status });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const config = getAuthConfig();
  if (!hasSameOrigin(request, config)) {
    return errorResponse(403, "ORIGIN_REJECTED", "Request origin is not allowed.");
  }
  if (!csrfIsValid(
    request.cookies.get(CSRF_COOKIE)?.value,
    request.headers.get("x-csrf-token"),
  )) {
    return errorResponse(403, "CSRF_REJECTED", "A valid CSRF token is required.");
  }

  const idempotencyKey = readIdempotencyKey(request);
  if (!idempotencyKey) {
    return errorResponse(400, "IDEMPOTENCY_KEY_REQUIRED", "A 32-byte base64url Idempotency-Key is required.");
  }

  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const tokenHash = token ? hashSessionToken(token) : null;
  const requestHash = hashRequest(
    config.hmacKey,
    "auth-logout-request-v1",
    tokenHash ?? "no-session",
  );

  try {
    const result = await withIdempotency(
      { key: `auth.logout:${idempotencyKey}`, requestHash },
      async (tx) => {
        if (tokenHash) {
          const session = await tx.authSession.findUnique({
            where: { tokenHash },
            include: { user: { include: authUserInclude } },
          });
          if (session && !session.revokedAt) {
            await tx.authSession.update({
              where: { id: session.id },
              data: { revokedAt: new Date() },
            });
            await appendAuthAudit(tx, {
              actorUserId: session.user.userId,
              actorFullName: session.user.fullName,
              action: "LOGOUT",
              entityId: session.id,
              reason: "User logged out",
              newValue: { sessionId: session.id },
            });
          }
        }
        return { status: 200, body: { loggedOut: true } };
      },
    );
    const response = NextResponse.json(result.body, { status: result.status });
    response.headers.set("Cache-Control", "no-store");
    clearAuthCookies(response, config);
    return response;
  } catch (error) {
    if (error instanceof IdempotencyConflictError) {
      return errorResponse(409, "IDEMPOTENCY_CONFLICT", error.message);
    }
    throw error;
  }
}
