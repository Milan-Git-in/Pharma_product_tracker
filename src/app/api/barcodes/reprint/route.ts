import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { reprintBarcode } from "../../../../../lib/masters/masters";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request);
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const id = typeof body.id === "string" ? body.id.trim() : "";
  const entityType = typeof body.entityType === "string" ? body.entityType.trim() : "";
  const labelSize = body.labelSize === "100x50" ? "100x50" : body.labelSize === "50x25" ? "50x25" : null;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";

  if (!id || !entityType || !labelSize || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Entity ID, entityType, labelSize (50x25/100x50), and reason of at least five characters are required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "barcodes.reprint",
    { id, entityType, labelSize, reason },
    async (tx) => {
      const data = await reprintBarcode(tx, id, entityType, labelSize, guard.context.actor, reason);
      return { status: 200, body: data as never };
    },
  );

  return result instanceof NextResponse ? result : mutationResponse(result);
}
