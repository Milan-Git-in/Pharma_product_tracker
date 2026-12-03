import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../../../lib/auth/admin-api";
import { BinderValidationError, updateStorageCrateContents } from "../../../../../../../lib/binders/binders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "movement.perform");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request, 65_536);
  if (!parsed.ok) return parsed.response;

  const { id } = await context.params;
  const body = parsed.body;
  const addTrayIds = Array.isArray(body.addTrayIds)
    ? body.addTrayIds.filter((v): v is string => typeof v === "string")
    : null;
  const removeTrayIds = Array.isArray(body.removeTrayIds)
    ? body.removeTrayIds.filter((v): v is string => typeof v === "string")
    : null;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";

  if (!id || !addTrayIds || !removeTrayIds || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Crate ID, tray ID arrays, and reason of at least five characters are required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "storage.crates.contents",
    { id, addTrayIds, removeTrayIds, reason },
    async (tx) => {
      try {
        const data = await updateStorageCrateContents(
          tx,
          id,
          { addTrayIds, removeTrayIds },
          guard.context.actor,
          reason,
        );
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
