import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  isRecord,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../../lib/auth/admin-api";
import {
  MasterEntityType,
  MasterValidationError,
  updateMasterEntity,
} from "../../../../../../lib/masters/masters";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID_TYPES = new Set<MasterEntityType>(["departments", "locations", "racks", "pallets"]);

type RouteContext = {
  params: Promise<{ type: string; id: string }>;
};

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "master.manage");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const { type, id } = await context.params;
  if (!VALID_TYPES.has(type as MasterEntityType) || !id) {
    return errorResponse(400, "INVALID_ENTITY_TYPE", "Valid master entity type and ID are required.");
  }

  const body = parsed.body;
  const updates = isRecord(body.updates) ? body.updates : null;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!updates || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Updates object and reason of at least five characters are required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    `masters.${type}.update`,
    { type, id, updates, reason },
    async (tx) => {
      try {
        const data = await updateMasterEntity(tx, type as MasterEntityType, id, updates, guard.context.actor, reason);
        return { status: 200, body: data as never };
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

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "master.manage");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const { type, id } = await context.params;
  if (!VALID_TYPES.has(type as MasterEntityType) || !id) {
    return errorResponse(400, "INVALID_ENTITY_TYPE", "Valid master entity type and ID are required.");
  }

  const body = parsed.body;
  const action = body.action === "ACTIVATE" || body.action === "DEACTIVATE" ? body.action : null;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!action || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Valid action (ACTIVATE/DEACTIVATE) and reason of at least five characters are required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    `masters.${type}.${action.toLowerCase()}`,
    { type, id, action, reason },
    async (tx) => {
      try {
        const data = await updateMasterEntity(
          tx,
          type as MasterEntityType,
          id,
          { active: action === "ACTIVATE" },
          guard.context.actor,
          reason,
        );
        return { status: 200, body: data as never };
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
