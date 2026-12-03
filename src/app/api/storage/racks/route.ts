import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { createStorageRack, MasterValidationError } from "../../../../../lib/masters/masters";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "master.manage");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const code = typeof body.code === "string" ? body.code.trim() : "";
  const coldRoomId = typeof body.coldRoomId === "string" ? body.coldRoomId.trim() : "";
  const rowCount = typeof body.rowCount === "number" ? body.rowCount : Number(body.rowCount);
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";

  if (!code || !coldRoomId || !Number.isSafeInteger(rowCount) || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Rack code, cold room, integer row count, and reason of at least five characters are required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "storage.racks.create",
    { code, coldRoomId, rowCount, reason },
    async (tx) => {
      try {
        const data = await createStorageRack(tx, { code, coldRoomId, rowCount }, guard.context.actor, reason);
        return { status: 201, body: data as never };
      } catch (error) {
        if (error instanceof MasterValidationError) {
          return { status: error.statusCode, body: { error: { code: error.code, message: error.message } } };
        }
        throw error;
      }
    },
  );

  return result instanceof NextResponse ? result : mutationResponse(result);
}
