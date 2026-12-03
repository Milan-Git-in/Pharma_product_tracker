import { NextRequest, NextResponse } from "next/server";
import {
  CSRF_COOKIE,
  SESSION_COOKIE,
  clearAuthCookies,
  getAuthConfig,
  newCsrfToken,
} from "../../../../../lib/auth/config";
import { resolveAuthSession } from "../../../../../lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const config = getAuthConfig();
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) {
    return NextResponse.json(
      { ok: false, error: { code: "UNAUTHENTICATED", message: "No active session." } },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const session = await resolveAuthSession(token);
  if (!session) {
    const response = NextResponse.json(
      { ok: false, error: { code: "UNAUTHENTICATED", message: "Session is expired or revoked." } },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
    clearAuthCookies(response, config);
    return response;
  }

  const csrfToken = request.cookies.get(CSRF_COOKIE)?.value || newCsrfToken();
  const response = NextResponse.json({
    ok: true,
    data: {
      user: session.user,
      expiresAt: session.expiresAt.toISOString(),
      csrfToken,
    },
  });
  response.headers.set("Cache-Control", "no-store");
  if (!request.cookies.get(CSRF_COOKIE)?.value) {
    response.cookies.set(CSRF_COOKIE, csrfToken, {
      path: "/",
      sameSite: "lax",
      secure: config.secureCookies,
      httpOnly: false,
      expires: session.expiresAt,
    });
  }
  return response;
}
