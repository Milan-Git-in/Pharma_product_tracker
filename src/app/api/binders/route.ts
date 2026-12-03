import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../lib/auth/admin-api";
import { requireSession } from "../../../../lib/auth/require-session";
import { BinderValidationError, createBinder, getBindersList } from "../../../../lib/binders/binders";
import { prisma } from "../../../../lib/prisma";
import type { NewBinderData } from "../../../../src/domain/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request, "binder.view");
  if (!auth.ok) return auth.response;

  const data = await getBindersList(prisma);
  return NextResponse.json({ ok: true, data }, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "binder.create");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const payload = parsed.body as unknown as NewBinderData;
  if (!payload || typeof payload.productName !== "string" || typeof payload.lotNo !== "string") {
    return errorResponse(400, "VALIDATION_ERROR", "Valid binder payload is required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "binders.create",
    payload,
    async (tx) => {
      try {
        const data = await createBinder(tx, payload, guard.context.actor);
        return { status: 201, body: data as never };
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
