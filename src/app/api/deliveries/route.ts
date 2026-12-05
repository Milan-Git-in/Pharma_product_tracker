import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../lib/auth/admin-api";
import { requireSession } from "../../../../lib/auth/require-session";
import { prisma } from "../../../../lib/prisma";
import {
  createDelivery,
  DeliveryValidationError,
  listDeliveries,
  type DeliveryItemInput,
  type DeliveryStatusValue,
} from "../../../../lib/deliveries";
import { isRecord } from "../../../../lib/auth/admin-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status");
  const status =
    statusParam === "ACTIVE" || statusParam === "RETURNED" ? (statusParam as DeliveryStatusValue) : undefined;
  const q = url.searchParams.get("q")?.slice(0, 200) || undefined;
  const limitParam = Number(url.searchParams.get("limit") ?? "200");

  const data = await listDeliveries(prisma, {
    ...(status ? { status } : {}),
    ...(q ? { q } : {}),
    limit: Number.isFinite(limitParam) ? limitParam : 200,
  });
  return NextResponse.json(
    { ok: true, data: { deliveries: data, generatedAt: new Date().toISOString() } },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request);
  if (!guard.ok) return guard.response;
  if (!guard.context.actor.roles.includes("INITIATOR")) {
    return errorResponse(403, "FORBIDDEN", "Only initiators can manage deliveries.");
  }
  const parsed = await readJsonObject(request, 65_536);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const items = Array.isArray(body.items)
    ? (body.items.filter(isRecord).map((item) => ({
        ...(typeof item.ref === "string" ? { ref: item.ref } : {}),
        ...(typeof item.binderId === "string" ? { binderId: item.binderId } : {}),
        ...(typeof item.trayId === "string" ? { trayId: item.trayId } : {}),
      })) as DeliveryItemInput[])
    : null;

  const result = await runIdempotentMutation(
    guard.context,
    "deliveries.create",
    body,
    async (tx) => {
      try {
        const delivery = await createDelivery(tx, guard.context.actor, {
          code: typeof body.code === "string" ? body.code : "",
          notes: typeof body.notes === "string" ? body.notes : null,
          items: items ?? [],
        });
        return { status: 201, body: delivery as never };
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
