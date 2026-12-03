import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE } from "./config";
import { resolveAuthSession } from "./session";
import { AuthUserDto, hasAuthPermission } from "./user";

type AuthenticatedSession = {
  user: AuthUserDto;
  expiresAt: Date;
};

export type SessionGuardResult =
  | { ok: true; session: AuthenticatedSession }
  | { ok: false; response: NextResponse };

function failure(status: number, code: string, message: string): SessionGuardResult {
  return {
    ok: false,
    response: NextResponse.json(
      { ok: false, error: { code, message } },
      { status, headers: { "Cache-Control": "no-store" } },
    ),
  };
}

export async function requireSession(
  request: NextRequest,
  permission?: string,
  options: { allowMustChangePassword?: boolean } = {},
): Promise<SessionGuardResult> {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) {
    return failure(401, "UNAUTHENTICATED", "An active session is required.");
  }

  const session = await resolveAuthSession(token);
  if (!session) {
    return failure(401, "UNAUTHENTICATED", "Session is expired or revoked.");
  }
  if (session.user.mustChangePassword && !options.allowMustChangePassword) {
    return failure(403, "PASSWORD_CHANGE_REQUIRED", "Change your password before continuing.");
  }
  if (permission && !hasAuthPermission(session.user, permission)) {
    return failure(403, "FORBIDDEN", `${permission} permission is required.`);
  }

  return { ok: true, session };
}
