import { AppRole, Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../../lib/auth/admin-api";
import { appendAuthAudit } from "../../../../../../lib/auth/audit";
import {
  groupDirectorySelect,
  parseRole,
  parseStringArray,
  toDirectoryGroup,
} from "../../../../../../lib/auth/directory";
import { prisma } from "../../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: { id: string } };

function isDuplicateError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function PATCH(request: NextRequest, { params }: RouteContext): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "group.manage");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  if (!params.id || params.id.length > 255) {
    return errorResponse(400, "VALIDATION_ERROR", "A valid group ID is required.");
  }

  const body = parsed.body;
  const version = body.version;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const name = body.name === undefined ? undefined : typeof body.name === "string" ? body.name.trim() : null;
  const role = body.role === undefined ? undefined : parseRole(body.role);
  const active = body.active === undefined ? undefined : body.active;
  const parsedPermissions = body.permissions === undefined ? undefined : parseStringArray(body.permissions);
  if (
    !Number.isInteger(version) || (version as number) < 0 ||
    reason.length < 5 || reason.length > 2_000 ||
    name === null || (name !== undefined && (!name || name.length > 255)) ||
    (body.role !== undefined && !role) ||
    (active !== undefined && typeof active !== "boolean") ||
    (body.permissions !== undefined && !parsedPermissions) ||
    (name === undefined && role === undefined && active === undefined && parsedPermissions === undefined)
  ) {
    return errorResponse(400, "VALIDATION_ERROR", "A valid group change, record version, and reason are required.");
  }
  const permissions = parsedPermissions ?? undefined;

  const requestBody = { id: params.id, version, name, role, active, permissions, reason };
  try {
    const result = await runIdempotentMutation(
      guard.context,
      "admin.groups.update",
      requestBody,
      async (tx) => {
        const existing = await tx.appGroup.findUnique({
          where: { id: params.id },
          select: groupDirectorySelect,
        });
        if (!existing) {
          return { status: 404, body: { error: { code: "NOT_FOUND", message: "Group was not found." } } };
        }
        if (existing.version !== version) {
          return { status: 409, body: { error: { code: "VERSION_CONFLICT", message: "This group changed. Reload it and retry." } } };
        }

        const data: Prisma.AppGroupUpdateManyMutationInput = {
          version: { increment: 1 },
        };
        if (name !== undefined) data.name = name;
        if (role !== undefined) data.role = role as AppRole;
        if (active !== undefined) data.active = active as boolean;
        const changed = await tx.appGroup.updateMany({
          where: { id: params.id, version: version as number },
          data,
        });
        if (changed.count !== 1) {
          return { status: 409, body: { error: { code: "VERSION_CONFLICT", message: "This group changed. Reload it and retry." } } };
        }
        if (permissions !== undefined) {
          await tx.groupPermission.deleteMany({ where: { groupId: params.id } });
          if (permissions.length) {
            await tx.groupPermission.createMany({
              data: permissions.map((permission) => ({ groupId: params.id, permission })),
            });
          }
        }

        const updated = await tx.appGroup.findUniqueOrThrow({
          where: { id: params.id },
          select: groupDirectorySelect,
        });
        const oldGroup = toDirectoryGroup(existing);
        const newGroup = toDirectoryGroup(updated);
        const permissionsOnly =
          permissions !== undefined &&
          name === undefined &&
          role === undefined &&
          active === undefined;
        await appendAuthAudit(tx, {
          actorUserId: guard.context.actor.userId,
          actorFullName: guard.context.actor.fullName,
          action: "ROLE_RIGHTS",
          entityType: "GROUP",
          entityId: params.id,
          field: permissionsOnly ? "permissions" : undefined,
          oldValue: permissionsOnly ? oldGroup.permissions : oldGroup,
          newValue: permissionsOnly ? newGroup.permissions : newGroup,
          reason,
        });
        return { status: 200, body: { group: newGroup } };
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
