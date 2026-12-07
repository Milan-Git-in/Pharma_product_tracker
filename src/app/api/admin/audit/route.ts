import { AppRole, Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../../lib/auth/require-session";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_AUDIT_ROWS = 1_000;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request, "audit.view");
  if (!auth.ok) return auth.response;

  const params = request.nextUrl.searchParams;
  const from = params.get("from")?.trim();
  const to = params.get("to")?.trim();
  const user = params.get("user")?.trim();
  const action = params.get("action")?.trim();
  const entityType = params.get("entityType")?.trim();
  const entityId = params.get("entityId")?.trim();
  const product = params.get("product")?.trim();
  const lot = params.get("lot")?.trim();
  const batch = params.get("batch")?.trim();
  const role = params.get("role")?.trim();
  const sort = params.get("sort")?.trim();

  const where: Prisma.AuditEntryWhereInput = {};
  const actorConditions: Prisma.AuditEntryWhereInput[] = [];
  if (user) actorConditions.push({ actorUserId: user });

  if (from || to) {
    where.at = {};
    if (from) {
      const fromDate = new Date(from);
      if (!Number.isNaN(fromDate.getTime())) where.at.gte = fromDate;
    }
    if (to) {
      const toDate = new Date(to);
      if (!Number.isNaN(toDate.getTime())) {
        // Include full end day if date-only string
        if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
          toDate.setUTCHours(23, 59, 59, 999);
        }
        where.at.lte = toDate;
      }
    }
  }

  if (action) where.action = action;
  if (entityType) where.entityType = entityType;
  if (entityId) where.entityId = entityId;
  if (product) where.productSnapshot = product;
  if (lot) where.lotNoSnapshot = { equals: lot, mode: "insensitive" };
  if (batch) where.batchNoSnapshot = { equals: batch, mode: "insensitive" };

  if (role && Object.values(AppRole).includes(role as AppRole)) {
    const groups = await prisma.appGroup.findMany({
      where: { role: role as AppRole, active: true },
      select: { id: true },
    });
    const memberships = groups.length
      ? await prisma.userGroup.findMany({
          where: { groupId: { in: groups.map((g) => g.id) } },
          select: { userId: true },
        })
      : [];
    // Audit rows key actors by login userId; memberships key by directory id.
    const memberRows = memberships.length
      ? await prisma.appUser.findMany({
          where: { id: { in: memberships.map((m) => m.userId) } },
          select: { userId: true },
        })
      : [];
    const actorIds = Array.from(new Set(memberRows.map((u) => u.userId)));
    actorConditions.push({ actorUserId: actorIds.length ? { in: actorIds } : { in: ["__no_such_user__"] } });
  }

  if (actorConditions.length === 1) {
    where.actorUserId = actorConditions[0].actorUserId;
  } else if (actorConditions.length > 1) {
    where.AND = actorConditions;
  }

  const rows = await prisma.auditEntry.findMany({
    where,
    orderBy: [{ seq: entityId || sort === "asc" ? "asc" : "desc" }],
    take: MAX_AUDIT_ROWS,
  });

  const entries = rows.map((row) => ({
    seq: Number(row.seq),
    at: row.at.toISOString(),
    userId: row.actorUserId,
    fullName: row.actorFullName,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    ...(row.field !== null ? { field: row.field } : {}),
    ...(row.oldValue !== null ? { oldValue: row.oldValue } : {}),
    ...(row.newValue !== null ? { newValue: row.newValue } : {}),
    ...(row.reason !== null ? { reason: row.reason } : {}),
    ...(row.productSnapshot !== null ? { product: row.productSnapshot } : {}),
    ...(row.lotNoSnapshot !== null ? { lotNo: row.lotNoSnapshot } : {}),
    ...(row.batchNoSnapshot !== null ? { batchNo: row.batchNoSnapshot } : {}),
    prevHash: row.previousHash.trim(),
    hash: row.hash.trim(),
  }));

  return NextResponse.json({ ok: true, data: entries }, {
    headers: { "Cache-Control": "no-store" },
  });
}
