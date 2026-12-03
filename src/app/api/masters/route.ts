import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  isRecord,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../lib/auth/admin-api";
import { requireSession } from "../../../../lib/auth/require-session";
import {
  createMasterEntity,
  getMastersDirectory,
  MasterEntityType,
  MasterValidationError,
} from "../../../../lib/masters/masters";
import { prisma } from "../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID_TYPES = new Set<MasterEntityType>(["departments", "locations", "racks", "pallets"]);

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const data = await getMastersDirectory(prisma);
  return NextResponse.json({ ok: true, data }, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "master.manage");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const type = typeof body.type === "string" ? body.type : "";
  const payload = isRecord(body.payload) ? body.payload : null;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";

  if (!VALID_TYPES.has(type as MasterEntityType) || !payload || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Valid master type, payload, and reason of at least five characters are required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    `masters.${type}.create`,
    { type, payload, reason },
    async (tx) => {
      try {
        const data = await createMasterEntity(tx, type as MasterEntityType, payload, guard.context.actor, reason);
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
