import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  isRecord,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { BinderValidationError, updateTrayStorage } from "../../../../../lib/binders/binders";
import type { ProductTray } from "../../../../../src/domain/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "binder.edit");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const { id } = await context.params;
  const body = parsed.body;
  const updates = isRecord(body.updates) ? (body.updates as unknown as Pick<ProductTray, "quantity" | "creationDate" | "expirationDate" | "inspectionStatus" | "crateId">) : null;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";

  if (!id || !updates || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Tray ID, updates object, and reason of at least five characters are required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "trays.update",
    { id, updates, reason },
    async (tx) => {
      try {
        const data = await updateTrayStorage(tx, id, updates, guard.context.actor, reason);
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
