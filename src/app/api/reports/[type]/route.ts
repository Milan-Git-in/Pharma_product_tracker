import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../../lib/auth/require-session";
import { hasAuthPermission } from "../../../../../lib/auth/user";
import {
  getActiveUsersReport,
  getBatchReport,
  getColdRoomInventoryReport,
  getMovementHoldTimeReport,
  getPrintLogReport,
  type ReportFilters,
} from "../../../../../lib/reports";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: { type: string } };

function filtersFrom(request: NextRequest): ReportFilters {
  const url = new URL(request.url);
  return {
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
    departmentId: url.searchParams.get("departmentId") ?? undefined,
    userId: url.searchParams.get("userId") ?? undefined,
    locationId: url.searchParams.get("locationId") ?? undefined,
    rackId: url.searchParams.get("rackId") ?? undefined,
  };
}

const REPORT_PERMISSIONS: Record<string, string> = {
  "cold-room-inventory": "report.view",
  "movement-hold-time": "report.view",
  "active-users": "report.active-users",
  batch: "report.view",
  "print-log": "audit.view",
};

export async function GET(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const permission = REPORT_PERMISSIONS[params.type];
  if (!permission) {
    return NextResponse.json(
      { ok: false, error: { code: "NOT_FOUND", message: `Unknown report type '${params.type}'.` } },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!hasAuthPermission(auth.session.user, permission)) {
    return NextResponse.json(
      { ok: false, error: { code: "FORBIDDEN", message: `${permission} permission is required.` } },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const filters = filtersFrom(request);
  const url = new URL(request.url);
  let data: unknown;

  switch (params.type) {
    case "cold-room-inventory":
      data = await getColdRoomInventoryReport(prisma, auth.session.user, filters);
      break;
    case "movement-hold-time":
      data = await getMovementHoldTimeReport(prisma, auth.session.user, filters);
      break;
    case "active-users":
      data = await getActiveUsersReport(prisma);
      break;
    case "batch": {
      const binderId = url.searchParams.get("binderId") ?? "";
      if (!binderId) {
        return NextResponse.json(
          { ok: false, error: { code: "VALIDATION_ERROR", message: "binderId query parameter is required." } },
          { status: 400, headers: { "Cache-Control": "no-store" } },
        );
      }
      const report = await getBatchReport(prisma, binderId);
      if (!report) {
        return NextResponse.json(
          { ok: false, error: { code: "NOT_FOUND", message: `Binder ${binderId} not found.` } },
          { status: 404, headers: { "Cache-Control": "no-store" } },
        );
      }
      data = report;
      break;
    }
    case "print-log":
      data = await getPrintLogReport(prisma, filters);
      break;
  }

  return NextResponse.json(
    { ok: true, data },
    { headers: { "Cache-Control": "no-store" } },
  );
}
