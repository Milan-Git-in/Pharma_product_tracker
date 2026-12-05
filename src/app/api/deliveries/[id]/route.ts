import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { requireSession } from "../../../../../lib/auth/require-session";
import { prisma } from "../../../../../lib/prisma";
import {
  DeliveryValidationError,
  getDelivery,
  updateDelivery,
  type DeliveryStatusValue,
} from "../../../../../lib/deliveries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: { id: string } };

export async function GET(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const delivery = await getDelivery(prisma, params.id);
  if (!delivery) {
    return errorResponse(404, "NOT_FOUND", "Delivery not found.");
  }
  return NextResponse.json(
    { ok: true, data: delivery },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PATCH(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request);
  if (!guard.ok) return guard.response;
  if (!guard.context.actor.roles.includes("INITIATOR")) {
    return errorResponse(403, "FORBIDDEN", "Only initiators can manage deliveries.");
  }
  const parsed = await readJsonObject(request, 16_384);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const status =
    body.status === "ACTIVE" || body.status === "RETURNED"
      ? (body.status as DeliveryStatusValue)
      : undefined;
  if (body.status !== undefined && !status) {
    return errorResponse(400, "VALIDATION_ERROR", "Status must be ACTIVE or RETURNED.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "deliveries.update",
    { id: params.id, ...body },
    async (tx) => {
      try {
        const delivery = await updateDelivery(tx, guard.context.actor, params.id, {
          ...(typeof body.code === "string" ? { code: body.code } : {}),
          ...(status ? { status } : {}),
          ...(body.notes === null || typeof body.notes === "string" ? { notes: body.notes as string | null } : {}),
          reason: typeof body.reason === "string" ? body.reason : "",
          ...(typeof body.expectedVersion === "number" ? { expectedVersion: body.expectedVersion } : {}),
        });
        return { status: 200, body: delivery as never };
      } catch (error) {
        if (error instanceof DeliveryValidationError) {
          return { status: error.statusCode, body: { error: { code: error.code, message: error.message } } };
        }
        throw error;
      }
    },
  );
  return result instanceof NextResponse ? result : mutationResponse(result);
}
