import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { requireSession } from "../../../../../lib/auth/require-session";
import { getSystemConfigValue, setSystemConfigValue } from "../../../../../lib/config/workflow";
import { SEED_SECURITY_POLICY } from "../../../../../src/config/seed";
import { prisma } from "../../../../../lib/prisma";
import type { SecurityPolicy } from "../../../../../src/domain/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CONFIG_KEY = "security_policy";

function validatePolicy(value: unknown): SecurityPolicy | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const p = value as Record<string, unknown>;
  const int = (v: unknown, min: number, max: number) =>
    typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null;
  const bool = (v: unknown) => (typeof v === "boolean" ? v : null);

  const minLength = int(p.minLength, 6, 128);
  const hardFloor = int(p.hardFloor, 6, 64);
  const requireUpper = bool(p.requireUpper);
  const requireNumber = bool(p.requireNumber);
  const requireSpecial = bool(p.requireSpecial);
  const historyCount = int(p.historyCount, 0, 24);
  const expiryDays = int(p.expiryDays, 0, 3650);
  const maxFailedAttempts = int(p.maxFailedAttempts, 3, 20);
  const idleLockMinutes = int(p.idleLockMinutes, 1, 480);
  const autoLogoffAfterLockMinutes = int(p.autoLogoffAfterLockMinutes, 1, 120);

  if (
    minLength === null || hardFloor === null || requireUpper === null ||
    requireNumber === null || requireSpecial === null || historyCount === null ||
    expiryDays === null || maxFailedAttempts === null || idleLockMinutes === null ||
    autoLogoffAfterLockMinutes === null || minLength < hardFloor
  ) {
    return null;
  }

  return {
    minLength,
    hardFloor,
    requireUpper,
    requireNumber,
    requireSpecial,
    historyCount,
    expiryDays,
    maxFailedAttempts,
    idleLockMinutes,
    autoLogoffAfterLockMinutes,
  };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const policy = await getSystemConfigValue<SecurityPolicy>(
    prisma,
    CONFIG_KEY,
    SEED_SECURITY_POLICY,
  );
  return NextResponse.json(
    { ok: true, data: { policy } },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "security.configure");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request, 8_192);
  if (!parsed.ok) return parsed.response;

  const policy = validatePolicy(parsed.body.policy ?? parsed.body);
  const reason = typeof parsed.body.reason === "string" ? parsed.body.reason.trim() : "";
  if (!policy) {
    return errorResponse(400, "VALIDATION_ERROR", "A complete, valid security policy object is required.");
  }
  if (reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "A reason of at least five characters is required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "system.security_policy.update",
    { policy, reason },
    async (tx) => {
      const saved = await setSystemConfigValue(
        tx,
        CONFIG_KEY,
        policy,
        guard.context.actor,
        "SECURITY_POLICY_UPDATED",
        "SECURITY_POLICY",
        reason,
      );
      return { status: 200, body: { policy: saved } as never };
    },
  );

  return result instanceof NextResponse ? result : mutationResponse(result);
}
