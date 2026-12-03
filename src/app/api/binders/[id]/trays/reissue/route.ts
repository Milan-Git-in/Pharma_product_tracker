import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../../../lib/auth/admin-api";
import { BinderValidationError, reissueLegacyTrayBarcodes } from "../../../../../../../lib/binders/binders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "barcode.manage");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const { id } = await context.params;
  const reason = typeof parsed.body.reason === "string" ? parsed.body.reason.trim() : "";
  if (!id || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Binder ID and a reason of at least five characters are required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "binders.trays.reissue",
    { id, reason },
    async (tx) => {
      try {
        const data = await reissueLegacyTrayBarcodes(tx, id, guard.context.actor, reason);
        return { status: 200, body: data as never };
      } catch (error) {
        if (error instanceof BinderValidationError) {
          return { status: error.statusCode, body: { error: { code: error.code, message: error.message } } };
        }
        throw error;
      }
    },
  );

  return result instanceof NextResponse ? result : mutationResponse(result);
}
