import { randomUUID } from "node:crypto";
import { AppUserStatus } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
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
import { passwordPolicyError } from "../../../../../lib/auth/password-policy";
import { hashPasswordArgon2id, verifyPasswordArgon2id } from "../../../../../lib/auth/password";
import { revokeUserSessions } from "../../../../../lib/auth/session";
import { withIdempotency, IdempotencyConflictError } from "../../../../../lib/db/idempotency";
import { prisma } from "../../../../../lib/prisma";
import { requireSession } from "../../../../../lib/auth/require-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PasswordInput = { currentPassword: string; newPassword: string };

function errorResponse(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ ok: false, error: { code, message } }, { status });
}

async function parseInput(request: NextRequest): Promise<PasswordInput | NextResponse> {
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > 8192) {
    return errorResponse(413, "REQUEST_TOO_LARGE", "Password request is too large.");
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return errorResponse(400, "INVALID_REQUEST", "Password request must be valid JSON.");
  }
  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body) ||
    typeof (body as Record<string, unknown>).currentPassword !== "string" ||
    typeof (body as Record<string, unknown>).newPassword !== "string"
  ) {
    return errorResponse(400, "INVALID_REQUEST", "Current and new passwords are required.");
  }
  const input = body as PasswordInput;
  if (!input.currentPassword || input.currentPassword.length > 1024) {
    return errorResponse(400, "INVALID_REQUEST", "Current password is invalid.");
  }
  const policyError = passwordPolicyError(input.newPassword);
  if (policyError) {
    return errorResponse(400, "PASSWORD_POLICY", policyError);
  }
  return input;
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

  const auth = await requireSession(request, undefined, { allowMustChangePassword: true });
  if (!auth.ok) return auth.response;

  const input = await parseInput(request);
  if (input instanceof NextResponse) return input;

  const user = await prisma.appUser.findUnique({
    where: { id: auth.session.user.id },
    select: { id: true, userId: true, fullName: true, status: true, passwordHash: true },
  });
  if (!user || user.status !== AppUserStatus.ACTIVE) {
    return errorResponse(401, "UNAUTHENTICATED", "An active session is required.");
  }
  if (!(await verifyPasswordArgon2id(input.currentPassword, user.passwordHash))) {
    return errorResponse(403, "CURRENT_PASSWORD_INVALID", "Current password is incorrect.");
  }
  if (await verifyPasswordArgon2id(input.newPassword, user.passwordHash)) {
    return errorResponse(400, "PASSWORD_REUSED", "Choose a password that is not among your last three passwords.");
  }

  const history = await prisma.userPasswordHistory.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    take: 3,
    select: { passwordHash: true },
  });
  for (const previous of history) {
    if (await verifyPasswordArgon2id(input.newPassword, previous.passwordHash)) {
      return errorResponse(400, "PASSWORD_REUSED", "Choose a password that is not among your last three passwords.");
    }
  }
  const newPasswordHash = await hashPasswordArgon2id(input.newPassword);
  const historyId = randomUUID();
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) {
    return errorResponse(401, "UNAUTHENTICATED", "An active session is required.");
  }
  const tokenHash = hashSessionToken(token);
  const requestHash = hashRequest(
    config.hmacKey,
    "auth-password-change-v1",
    JSON.stringify([user.id, input.currentPassword, input.newPassword]),
  );

  try {
    const result = await withIdempotency(
      { key: `auth.password:${idempotencyKey}`, requestHash },
      async (tx) => {
        const changed = await tx.appUser.updateMany({
          where: {
            id: user.id,
            status: AppUserStatus.ACTIVE,
            passwordHash: user.passwordHash,
          },
          data: {
            passwordHash: newPasswordHash,
            mustChangePassword: false,
            passwordChangedAt: new Date(),
            failedAttempts: 0,
            lockedUntil: null,
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          return {
            status: 409,
            body: { error: { code: "CREDENTIALS_CHANGED", message: "Account credentials changed; sign in again." } },
          };
        }

        await tx.userPasswordHistory.create({
          data: { id: historyId, userId: user.id, passwordHash: newPasswordHash },
        });
        await revokeUserSessions(tx, user.id);
        await appendAuthAudit(tx, {
          actorUserId: user.userId,
          actorFullName: user.fullName,
          action: "PASSWORD_CHANGE",
          entityType: "CREDENTIAL",
          entityId: user.id,
          field: "password",
          reason: "User changed password",
          newValue: { passwordChanged: true },
        });
        return { status: 200, body: { changed: true } };
      },
    );
    const response = NextResponse.json(result.body, { status: result.status });
    response.headers.set("Cache-Control", "no-store");
    if (result.status === 200) clearAuthCookies(response, config);
    return response;
  } catch (error) {
    if (error instanceof IdempotencyConflictError) {
      return errorResponse(409, "IDEMPOTENCY_CONFLICT", error.message);
    }
    throw error;
  }
}
