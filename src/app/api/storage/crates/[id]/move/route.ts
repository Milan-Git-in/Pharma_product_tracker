import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  isRecord,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../../../lib/auth/admin-api";
import { BinderValidationError, moveStorageCrate } from "../../../../../../../lib/binders/binders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "movement.perform");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const { id } = await context.params;
  const body = parsed.body;
  const destination = isRecord(body.destination)
    ? {
        rowId: typeof body.destination.rowId === "string" ? body.destination.rowId : undefined,
        locationId: typeof body.destination.locationId === "string" ? body.destination.locationId : undefined,
      }
    : null;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";

  if (!id || !destination || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Crate ID, destination, and reason of at least five characters are required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "storage.crates.move",
    { id, destination, reason },
    async (tx) => {
      try {
        const data = await moveStorageCrate(tx, id, destination, guard.context.actor, reason);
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
