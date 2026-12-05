import { NextRequest, NextResponse } from "next/server";
import { ESignMeaning } from "@prisma/client";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../../lib/auth/admin-api";
import { hasAuthPermission } from "../../../../../../lib/auth/user";
import { SignatureError, signaturePermission, signBinder } from "../../../../../../lib/signatures";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Apply a 21 CFR Part 11 electronic signature to a binder (SPEC R8).
 * Body: { meaning: "INITIATOR"|"REVIEW"|"APPROVAL", password: string }
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } },
): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request);
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request, 8_192);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const meaning = typeof body.meaning === "string" ? body.meaning : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!Object.values(ESignMeaning).includes(meaning as ESignMeaning)) {
    return errorResponse(400, "VALIDATION_ERROR", "meaning must be INITIATOR, REVIEW, or APPROVAL.");
  }
  if (!hasAuthPermission(guard.context.actor, signaturePermission(meaning as ESignMeaning))) {
    return errorResponse(403, "FORBIDDEN", `The ${signaturePermission(meaning as ESignMeaning)} permission is required.`);
  }

  const result = await runIdempotentMutation(
    guard.context,
    "binder.sign",
    { binderId: params.id, meaning, password: "[redacted]" },
    async (tx) => {
      try {
        const data = await signBinder(
          tx,
          params.id,
          meaning as ESignMeaning,
          password,
          guard.context.actor,
        );
        return { status: 200, body: data as never };
      } catch (error) {
        if (error instanceof SignatureError) {
          return {
            status: error.statusCode,
            body: { error: { code: error.code, message: error.message } },
          };
        }
        throw error;
      }
    },
  );

  return result instanceof NextResponse ? result : mutationResponse(result);
}
