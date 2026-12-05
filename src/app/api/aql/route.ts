import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../lib/auth/admin-api";
import { requireSession } from "../../../../lib/auth/require-session";
import { prisma } from "../../../../lib/prisma";
import { AqlValidationError, createAqlCheck, getAqlStatus, type AqlSampleInput } from "../../../../lib/aql";
import { AqlOutcome } from "@prisma/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const binderId = new URL(request.url).searchParams.get("binderId")?.slice(0, 255);
  if (!binderId) {
    return errorResponse(400, "VALIDATION_ERROR", "binderId is required.");
  }

  const data = await getAqlStatus(prisma, binderId);
  if (!data.binder) {
    return errorResponse(404, "NOT_FOUND", "Batch not found.");
  }
  return NextResponse.json(
    { ok: true, data },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request);
  if (!guard.ok) return guard.response;
  if (!guard.context.actor.roles.includes("QA")) {
    return errorResponse(403, "FORBIDDEN", "Only QA personnel can sign AQL checks.");
  }
  const parsed = await readJsonObject(request, 65_536);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const outcome = body.outcome === "PASS" || body.outcome === "FAIL" ? (body.outcome as AqlOutcome) : null;
  const samples: AqlSampleInput[] = Array.isArray(body.samples)
    ? body.samples
        .filter(
          (entry): entry is { trayId: unknown; vialsTaken: unknown } =>
            typeof entry === "object" && entry !== null,
        )
        .map((entry) => ({
          trayId: typeof entry.trayId === "string" ? entry.trayId : "",
          vialsTaken: typeof entry.vialsTaken === "number" ? entry.vialsTaken : -1,
        }))
    : [];

  const result = await runIdempotentMutation(
    guard.context,
    "aql.create",
    body,
    async (tx) => {
      try {
        const data = await createAqlCheck(tx, guard.context.actor, {
          binderId: typeof body.binderId === "string" ? body.binderId : "",
          outcome: outcome ?? ("" as AqlOutcome),
          samples,
          remarks: typeof body.remarks === "string" ? body.remarks : null,
          password: typeof body.password === "string" ? body.password : "",
        });
        return { status: 201, body: data as never };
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
