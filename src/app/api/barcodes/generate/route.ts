import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  isRecord,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { generateBarcodes, MasterValidationError } from "../../../../../lib/masters/masters";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID_ENTITIES = new Set(["RACK", "PALLET", "BINDER", "TRAY"]);

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "barcode.manage");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const entity = typeof body.entity === "string" ? body.entity : "";
  const count = typeof body.count === "number" ? body.count : Number(body.count ?? 1);
  const context = isRecord(body.context)
    ? {
        locationCode: typeof body.context.locationCode === "string" ? body.context.locationCode : undefined,
        deptCode: typeof body.context.deptCode === "string" ? body.context.deptCode : undefined,
      }
    : undefined;
  const reason = typeof body.reason === "string" ? body.reason.trim() : undefined;

  if (!VALID_ENTITIES.has(entity) || !Number.isSafeInteger(count) || count < 1 || count > 500) {
    return errorResponse(400, "VALIDATION_ERROR", "Valid entity (RACK/PALLET/BINDER/TRAY) and count between 1 and 500 are required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "barcodes.generate",
    { entity, count, context, reason },
    async (tx) => {
      try {
        const data = await generateBarcodes(
          tx,
          entity as "RACK" | "PALLET" | "BINDER" | "TRAY",
          count,
          context,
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
