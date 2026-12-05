import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { logReportPrint } from "../../../../../lib/reports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Record a report print/export event in the audit chain (SPEC R5, R9).
 * Body: { reportType, format: "SCREEN"|"CSV"|"PDF", filters?, checksum? }
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "report.print");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request, 16_384);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const reportType = typeof body.reportType === "string" ? body.reportType.trim() : "";
  const format = typeof body.format === "string" ? body.format.toUpperCase() : "";
  const filters =
    typeof body.filters === "object" && body.filters !== null && !Array.isArray(body.filters)
      ? (body.filters as Record<string, unknown>)
      : {};
  const checksum = typeof body.checksum === "string" ? body.checksum : undefined;

  if (!reportType || reportType.length > 100) {
    return errorResponse(400, "VALIDATION_ERROR", "reportType is required.");
  }
  if (!["SCREEN", "CSV", "PDF"].includes(format)) {
    return errorResponse(400, "VALIDATION_ERROR", "format must be SCREEN, CSV, or PDF.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "reports.print",
    { reportType, format, filters, checksum: checksum ?? null },
    async (tx) => {
      await logReportPrint(tx, guard.context.actor, {
        reportType,
        filters,
        format: format as "SCREEN" | "CSV" | "PDF",
        ...(checksum ? { checksum } : {}),
      });
      return { status: 200, body: { logged: true } };
    },
  );

  return result instanceof NextResponse ? result : mutationResponse(result);
}
