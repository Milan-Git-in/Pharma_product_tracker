import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../../lib/auth/admin-api";
import { BinderValidationError, moveTrayStage } from "../../../../../../lib/binders/binders";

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
  const actingRole = body.actingRole === "ADMIN" || body.actingRole === "INITIATOR"
    ? body.actingRole
    : null;
  const expectedVersion = Number(body.expectedVersion);
  const nextStageId = typeof body.nextStageId === "string" ? body.nextStageId.trim() : "";
  const remarks = typeof body.remarks === "string" ? body.remarks.trim() : "";
  const locationId = typeof body.locationId === "string" ? body.locationId.trim() : "";
  const equipmentId = typeof body.equipmentId === "string" ? body.equipmentId.trim() : undefined;
  const rackId = typeof body.rackId === "string" ? body.rackId.trim() : undefined;
  const confirmedCrateId = typeof body.confirmedCrateId === "string" ? body.confirmedCrateId : undefined;
  let vialCountsValid = true;
  const optionalCount = (key: string): number | undefined => {
    const value = body[key];
    if (value === undefined || value === null || value === "") return undefined;
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      vialCountsValid = false;
      return undefined;
    }
    return parsed;
  };
  const dilutionVialCount = optionalCount("dilutionVialCount");
  const inspectedVialCount = optionalCount("inspectedVialCount");
  const uninspectedVialCount = optionalCount("uninspectedVialCount");

  if (
    !id
    || !nextStageId
    || !Number.isSafeInteger(expectedVersion)
    || !actingRole
    || remarks.length < 5
    || remarks.length > 2_000
    || !locationId
    || (body.equipmentId !== undefined && typeof body.equipmentId !== "string")
    || (body.rackId !== undefined && typeof body.rackId !== "string")
    || (equipmentId !== undefined && equipmentId.length === 0)
    || (rackId !== undefined && rackId.length === 0)
    || (confirmedCrateId !== undefined && !confirmedCrateId.trim())
    || !vialCountsValid
  ) {
    return errorResponse(
      400,
      "VALIDATION_ERROR",
      "Tray ID, destination phase, current version, authorized role, location, and movement remarks are required.",
    );
  }

  const result = await runIdempotentMutation(
    guard.context,
    "trays.move",
    {
      id,
      nextStageId,
      actingRole,
      expectedVersion,
      remarks,
      locationId,
      ...(equipmentId ? { equipmentId } : {}),
      ...(rackId ? { rackId } : {}),
      confirmedCrateId,
      ...(dilutionVialCount !== undefined ? { dilutionVialCount } : {}),
      ...(inspectedVialCount !== undefined ? { inspectedVialCount } : {}),
      ...(uninspectedVialCount !== undefined ? { uninspectedVialCount } : {}),
    },
    async (tx) => {
      try {
        const data = await moveTrayStage(
          tx,
          id,
          {
            nextStageId,
            actingRole,
            expectedVersion,
            remarks,
            locationId,
            ...(equipmentId ? { equipmentId } : {}),
            ...(rackId ? { rackId } : {}),
            ...(confirmedCrateId ? { confirmedCrateId } : {}),
            ...(dilutionVialCount !== undefined ? { dilutionVialCount } : {}),
            ...(inspectedVialCount !== undefined ? { inspectedVialCount } : {}),
            ...(uninspectedVialCount !== undefined ? { uninspectedVialCount } : {}),
          },
          guard.context.actor,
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
