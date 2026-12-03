import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  isRecord,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { requireSession } from "../../../../../lib/auth/require-session";
import {
  ConfigValidationError,
  getSignRoute,
  updateSignRoute,
} from "../../../../../lib/config/workflow";
import { prisma } from "../../../../../lib/prisma";
import type { SignRoute } from "../../../../../src/domain/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const data = await getSignRoute(prisma);
  return NextResponse.json({ ok: true, data }, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "workflow.configure");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const route = isRecord(body.route) ? (body.route as unknown as SignRoute) : null;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";

  if (!route || !Array.isArray(route.steps) || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Signature route steps and reason of at least five characters are required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "config.sign_route.update",
    { route, reason },
    async (tx) => {
      try {
        const data = await updateSignRoute(tx, route, guard.context.actor, reason);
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
