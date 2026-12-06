import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { requireSession } from "../../../../../lib/auth/require-session";
import {
  ConfigValidationError,
  getWorkflowStages,
  updateWorkflowStages,
} from "../../../../../lib/config/workflow";
import { prisma } from "../../../../../lib/prisma";
import type { WorkflowStage } from "../../../../../src/domain/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const data = await getWorkflowStages(prisma);
  const occupancyRows = await prisma.productTray.groupBy({
    by: ["stageId"],
    _count: { _all: true },
  });
  const occupancy = Object.fromEntries(
    occupancyRows.map((row) => [row.stageId, row._count._all]),
  );
  return NextResponse.json({ ok: true, data: { ...data, occupancy } }, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "workflow.configure");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request, 65_536);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const stages = Array.isArray(body.stages) ? (body.stages as WorkflowStage[]) : null;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";

  if (!stages || stages.length === 0 || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Stages array and reason of at least five characters are required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "config.workflow.update",
    { stages, reason },
    async (tx) => {
      try {
        const data = await updateWorkflowStages(tx, stages, guard.context.actor, reason);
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
