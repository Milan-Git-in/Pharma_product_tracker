import { NextRequest, NextResponse } from "next/server";
import { IdempotencyConflictError, withIdempotency } from "../../../../../lib/db/idempotency";
import { prisma } from "../../../../../lib/prisma";
import {
  deriveSessionToken,
  getAuthConfig,
  hashRequest,
  hasSameOrigin,
  newCsrfToken,
  readIdempotencyKey,
  setAuthCookies,
} from "../../../../../lib/auth/config";
import { executeLoginAttempt } from "../../../../../lib/auth/login";
import { hashPasswordArgon2id, verifyPasswordArgon2id } from "../../../../../lib/auth/password";
import { authUserInclude, toAuthUserDto } from "../../../../../lib/auth/user";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type LoginInput = { userId: string; password: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorResponse(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ ok: false, error: { code, message } }, { status });
}

async function parseInput(request: NextRequest): Promise<LoginInput | NextResponse> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    return errorResponse(400, "INVALID_REQUEST", "Request body could not be read.");
  }
  if (Buffer.byteLength(text, "utf8") > 8192) {
    return errorResponse(413, "REQUEST_TOO_LARGE", "Login request is too large.");
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return errorResponse(400, "INVALID_REQUEST", "Login request must be valid JSON.");
  }
  if (
    !isRecord(body) ||
    typeof body.userId !== "string" ||
    typeof body.password !== "string" ||
    body.userId.trim().length === 0 ||
    body.userId.trim().length > 255 ||
    body.password.length === 0 ||
    body.password.length > 1024
  ) {
    return errorResponse(400, "INVALID_REQUEST", "A valid user ID and password are required.");
  }
  return { userId: body.userId.trim(), password: body.password };
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const config = getAuthConfig();
  if (!hasSameOrigin(request, config)) {
    return errorResponse(403, "ORIGIN_REJECTED", "Request origin is not allowed.");
  }

  const idempotencyKey = readIdempotencyKey(request);
  if (!idempotencyKey) {
    return errorResponse(400, "IDEMPOTENCY_KEY_REQUIRED", "A 32-byte base64url Idempotency-Key is required.");
  }

  const input = await parseInput(request);
  if (input instanceof NextResponse) {
    return input;
  }

  const canonicalUserId = input.userId.toLowerCase();
  const candidate = await prisma.appUser.findUnique({
    where: { userIdCanonical: canonicalUserId },
    select: { id: true, passwordHash: true },
  });
  const passwordMatches = candidate
    ? await verifyPasswordArgon2id(input.password, candidate.passwordHash)
    : (await hashPasswordArgon2id(input.password), false);
  const requestHash = hashRequest(
    config.hmacKey,
    "auth-login-request-v1",
    JSON.stringify([canonicalUserId, input.password]),
  );

  let result;
  try {
    result = await withIdempotency(
      { key: `auth.login:${idempotencyKey}`, requestHash },
      (tx) => executeLoginAttempt(tx, {
        candidate,
        passwordMatches,
        idempotencyKey,
        hmacKey: config.hmacKey,
      }),
    );
  } catch (error) {
    if (error instanceof IdempotencyConflictError) {
      return errorResponse(409, "IDEMPOTENCY_CONFLICT", error.message);
    }
    throw error;
  }

  const resultBody: unknown = result.body;
  if (result.status !== 200 || !isRecord(resultBody) || typeof resultBody.sessionId !== "string") {
    return NextResponse.json(result.body, { status: result.status });
  }

  const session = await prisma.authSession.findUnique({
    where: { id: resultBody.sessionId },
    include: { user: { include: authUserInclude } },
  });
  if (
    !session ||
    session.revokedAt ||
    session.expiresAt <= new Date() ||
    session.user.status !== "ACTIVE" ||
    !session.user.groupMemberships.some((membership) => membership.group.active)
  ) {
    return errorResponse(409, "SESSION_UNAVAILABLE", "The sign-in session is no longer available.");
  }

  const token = deriveSessionToken(config.hmacKey, idempotencyKey, session.id);
  const csrfToken = newCsrfToken();
  const response = NextResponse.json({
    ok: true,
    data: {
      user: toAuthUserDto(session.user),
      expiresAt: session.expiresAt.toISOString(),
      csrfToken,
    },
  });
  response.headers.set("Cache-Control", "no-store");
  setAuthCookies(response, config, token, csrfToken, session.expiresAt);
  return response;
}
