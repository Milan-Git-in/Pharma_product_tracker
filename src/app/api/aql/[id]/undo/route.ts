import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../../lib/auth/admin-api";
import { prisma } from "../../../../../../lib/prisma";
import { AqlValidationError, undoAqlCheck } from "../../../../../../lib/aql";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request);
  if (!guard.ok) return guard.response;
  if (!guard.context.actor.roles.includes("ADMIN")) {
    return errorResponse(403, "FORBIDDEN", "Only ADMIN can undo an AQL check.");
  }
  const parsed = await readJsonObject(request, 8_192);
  if (!parsed.ok) return parsed.response;

  const { id } = await context.params;
  const body = parsed.body;
  const password = typeof body.password === "string" ? body.password : "";

  const result = await runIdempotentMutation(
    guard.context,
    "aql.undo",
    { id, passwordProvided: password.length > 0 },
    async (tx) => {
      try {
        const data = await undoAqlCheck(tx, guard.context.actor, id, password);
        return { status: 200, body: data as never };
      } catch (error) {
        if (error instanceof AqlValidationError) {
          return { status: error.statusCode, body: { error: { code: error.code, message: error.message } } };
        }
        throw error;
      }
    },
  );
  return result instanceof NextResponse ? result : mutationResponse(result);
}
