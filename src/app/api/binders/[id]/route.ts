import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { BinderValidationError, updateBinderHoldLimit } from "../../../../../lib/binders/binders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

/** PATCH /api/binders/[id] — currently supports the per-batch hold-limit override. */
export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "binder.edit");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const { id } = await context.params;
  const body = parsed.body;
  const holdLimitMinutes =
    body.holdLimitMinutes === null
      ? null
      : typeof body.holdLimitMinutes === "number" && Number.isSafeInteger(body.holdLimitMinutes)
        ? body.holdLimitMinutes
        : undefined;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const expectedVersion =
    typeof body.expectedVersion === "number" && Number.isSafeInteger(body.expectedVersion)
      ? body.expectedVersion
      : undefined;

  if (!id || holdLimitMinutes === undefined || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(
      400,
      "VALIDATION_ERROR",
      "Binder ID, holdLimitMinutes (integer minutes or null), and a reason of at least five characters are required.",
    );
  }

  const result = await runIdempotentMutation(
    guard.context,
    "binders.hold-limit.update",
    { id, holdLimitMinutes, reason, expectedVersion },
    async (tx) => {
      try {
        const data = await updateBinderHoldLimit(tx, id, holdLimitMinutes, guard.context.actor, reason, expectedVersion);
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
