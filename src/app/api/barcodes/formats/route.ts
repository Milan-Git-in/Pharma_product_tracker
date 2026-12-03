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
  getBarcodeFormats,
  MasterValidationError,
  updateBarcodeFormats,
} from "../../../../../lib/masters/masters";
import { prisma } from "../../../../../lib/prisma";
import type { BarcodeFormat } from "../../../../../src/domain/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const formats = await getBarcodeFormats(prisma);
  return NextResponse.json({ ok: true, data: formats }, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "barcode.manage");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request, 32_768);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const formats = Array.isArray(body.formats) ? (body.formats as BarcodeFormat[]) : null;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";

  if (!formats || formats.length === 0 || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Formats array and reason of at least five characters are required.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "barcodes.formats.update",
    { formats, reason },
    async (tx) => {
      try {
        const data = await updateBarcodeFormats(tx, formats, guard.context.actor, reason);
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
