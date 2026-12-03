import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  isRecord,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { ConfigValidationError, importFullConfig } from "../../../../../lib/config/workflow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "workflow.configure");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request, 262_144);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const importData = isRecord(body.importData) ? body.importData : null;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";

  if (!importData || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Configuration payload and reason of at least five characters are required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "config.import",
    { importData, reason },
    async (tx) => {
      try {
        const data = await importFullConfig(tx, importData, guard.context.actor, reason);
        return { status: 200, body: data as never };
      } catch (error) {
        if (error instanceof ConfigValidationError) {
          return { status: error.statusCode, body: { error: { code: error.code, message: error.message } } };
        }
        throw error;
      }
    },
  );

  return result instanceof NextResponse ? result : mutationResponse(result);
}
