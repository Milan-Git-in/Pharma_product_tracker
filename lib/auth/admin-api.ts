import { NextRequest, NextResponse } from "next/server";
import { csrfIsValid, getAuthConfig, hashRequest, hasSameOrigin, readIdempotencyKey, CSRF_COOKIE } from "./config";
import { requireSession } from "./require-session";
import type { AuthUserDto } from "./user";
import { IdempotencyConflictError, withIdempotency, type IdempotentResponse } from "../db/idempotency";

export type AdminMutationContext = {
  hmacKey: Buffer;
  idempotencyKey: string;
  actor: AuthUserDto;
};

export type GuardResult =
  | { ok: true; context: AdminMutationContext }
  | { ok: false; response: NextResponse };

export function errorResponse(status: number, code: string, message: string): NextResponse {
  return NextResponse.json(
    { ok: false, error: { code, message } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export async function authorizeAdminMutation(
  request: NextRequest,
  permission?: string,
): Promise<GuardResult> {
  const config = getAuthConfig();
  if (!hasSameOrigin(request, config)) {
    return { ok: false, response: errorResponse(403, "ORIGIN_REJECTED", "Request origin is not allowed.") };
  }
  if (!csrfIsValid(
    request.cookies.get(CSRF_COOKIE)?.value,
    request.headers.get("x-csrf-token"),
  )) {
    return { ok: false, response: errorResponse(403, "CSRF_REJECTED", "A valid CSRF token is required.") };
  }

  const idempotencyKey = readIdempotencyKey(request);
  if (!idempotencyKey) {
    return {
      ok: false,
      response: errorResponse(400, "IDEMPOTENCY_KEY_REQUIRED", "A 32-byte base64url Idempotency-Key is required."),
    };
  }

  const auth = await requireSession(request, permission);
  if (!auth.ok) return auth;
  return {
    ok: true,
    context: {
      hmacKey: config.hmacKey,
      idempotencyKey,
      actor: auth.session.user,
    },
  };
}

export async function readJsonObject(
  request: NextRequest,
  maxBytes = 16_384,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: NextResponse }> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, response: errorResponse(400, "INVALID_REQUEST", "Request body could not be read.") };
  }
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    return { ok: false, response: errorResponse(413, "REQUEST_TOO_LARGE", "Request body is too large.") };
  }
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new Error("Expected an object.");
    }
    return { ok: true, body: body as Record<string, unknown> };
  } catch {
    return { ok: false, response: errorResponse(400, "INVALID_REQUEST", "Request body must be a JSON object.") };
  }
}

export async function runIdempotentMutation(
  context: AdminMutationContext,
  namespace: string,
  requestBody: unknown,
  operation: Parameters<typeof withIdempotency>[1],
): Promise<IdempotentResponse | NextResponse> {
  const requestHash = hashRequest(
    context.hmacKey,
    namespace,
    JSON.stringify(requestBody),
  );
  try {
    return await withIdempotency(
      { key: `${namespace}:${context.idempotencyKey}`, requestHash },
      operation,
    );
  } catch (error) {
    if (error instanceof IdempotencyConflictError) {
      return errorResponse(409, "IDEMPOTENCY_CONFLICT", error.message);
    }
    throw error;
  }
}

export function mutationResponse(result: IdempotentResponse): NextResponse {
  const body: unknown = result.body;
  const payload = typeof body === "object" && body !== null && "error" in body
    ? { ok: false, error: (body as { error: unknown }).error }
    : { ok: true, data: body };
  return NextResponse.json(payload, {
    status: result.status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
