import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../../lib/auth/admin-api";
import { BinderValidationError, issueTrayBarcodes } from "../../../../../../lib/binders/binders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "binder.create");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const { id } = await context.params;
  const body = parsed.body;
  const trayCount = typeof body.trayCount === "number" ? body.trayCount : Number(body.trayCount);
  const capacity = body.capacity !== undefined ? Number(body.capacity) : undefined;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";

  if (!id || !Number.isSafeInteger(trayCount) || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Binder ID, integer tray count, and reason of at least five characters are required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "binders.trays.issue",
    { id, trayCount, capacity, reason },
    async (tx) => {
      try {
        const data = await issueTrayBarcodes(tx, id, trayCount, guard.context.actor, reason, capacity);
        return { status: 201, body: data as never };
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
