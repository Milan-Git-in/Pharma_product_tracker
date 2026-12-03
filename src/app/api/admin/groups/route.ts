import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { appendAuthAudit } from "../../../../../lib/auth/audit";
import {
  DirectoryLimitError,
  getGroupDirectory,
  parseRole,
  parseStringArray,
  toDirectoryGroup,
} from "../../../../../lib/auth/directory";
import { prisma } from "../../../../../lib/prisma";
import { requireSession } from "../../../../../lib/auth/require-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isDuplicateError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request, "group.manage");
  if (!auth.ok) return auth.response;

  try {
    const directory = await getGroupDirectory(prisma);
    return NextResponse.json({ ok: true, data: directory }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof DirectoryLimitError) {
      return errorResponse(413, "DIRECTORY_TOO_LARGE", error.message);
    }
    throw error;
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "group.manage");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const role = parseRole(body.role);
  const permissions = parseStringArray(body.permissions);
  const active = body.active === undefined ? true : body.active;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (
    !name || name.length > 255 || !role || !permissions ||
    typeof active !== "boolean" ||
    reason.length < 5 || reason.length > 2_000
  ) {
    return errorResponse(400, "VALIDATION_ERROR", "A valid group name, role, permission list, active state, and reason are required.");
  }

  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
  const id = `group-${slug || "role"}-${randomUUID()}`;
  const requestBody = { name, role, permissions, active, reason };
  try {
    const result = await runIdempotentMutation(
      guard.context,
      "admin.groups.create",
      requestBody,
      async (tx) => {
        const group = await tx.appGroup.create({
          data: {
            id,
            name,
            role,
            active,
            permissions: { create: permissions.map((permission) => ({ permission })) },
          },
          select: {
            id: true,
            name: true,
            role: true,
            active: true,
            version: true,
            permissions: {
              select: { permission: true },
              orderBy: { permission: "asc" },
            },
          },
        });
        const safeGroup = toDirectoryGroup(group);
        await appendAuthAudit(tx, {
          actorUserId: guard.context.actor.userId,
          actorFullName: guard.context.actor.fullName,
          action: "ROLE_RIGHTS",
          entityType: "GROUP",
          entityId: group.id,
          reason,
          newValue: safeGroup,
        });
        return { status: 201, body: { group: safeGroup } };
      },
    );
    if (result instanceof NextResponse) return result;
    return mutationResponse(result);
  } catch (error) {
    if (isDuplicateError(error)) {
      return errorResponse(409, "DUPLICATE_GROUP_NAME", "A group with that name already exists.");
    }
    throw error;
  }
}
