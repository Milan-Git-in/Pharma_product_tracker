import { randomBytes, randomUUID } from "node:crypto";
import { AppUserStatus, Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  isRecord,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../../lib/auth/admin-api";
import { appendAuthAudit } from "../../../../../../lib/auth/audit";
import {
  parseESignMeanings,
  parseStringArray,
  toDirectoryUser,
  userDirectorySelect,
} from "../../../../../../lib/auth/directory";
import { hashPasswordArgon2id } from "../../../../../../lib/auth/password";
import { decryptIdempotentSecret, encryptIdempotentSecret } from "../../../../../../lib/auth/secret-response";
import { revokeUserSessions } from "../../../../../../lib/auth/session";
import { prisma } from "../../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: { id: string } };
type UserAction = "LOCK" | "UNLOCK" | "DEACTIVATE" | "REACTIVATE" | "RESET_PASSWORD";

function isDuplicateError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function temporaryPassword(): string {
  return `Temp#9${randomBytes(24).toString("base64url")}`;
}

function encryptedResponse(result: {
  status: number;
  body: Prisma.InputJsonValue | Prisma.JsonValue;
}, key: Buffer): NextResponse {
  if (
    result.status === 200 &&
    isRecord(result.body) &&
    "temporaryPasswordEncrypted" in result.body
  ) {
    const { temporaryPasswordEncrypted, ...data } = result.body as {
      temporaryPasswordEncrypted: { version: 1; iv: string; tag: string; ciphertext: string };
      user: unknown;
    };
    return NextResponse.json({
      ok: true,
      data: {
        ...data,
        temporaryPassword: decryptIdempotentSecret(temporaryPasswordEncrypted, key),
      },
    }, { status: result.status, headers: { "Cache-Control": "no-store" } });
  }
  return mutationResponse(result);
}

export async function PATCH(request: NextRequest, { params }: RouteContext): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "user.manage");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const version = body.version;
  const fullName = typeof body.fullName === "string" ? body.fullName.trim() : "";
  const departmentId = typeof body.departmentId === "string" ? body.departmentId.trim() : "";
  const groupIds = parseStringArray(body.groupIds);
  const eSignMeanings = parseESignMeanings(body.eSignMeanings);
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (
    !Number.isInteger(version) || (version as number) < 0 ||
    !fullName || fullName.length > 255 ||
    !departmentId || departmentId.length > 255 ||
    !groupIds || groupIds.length === 0 ||
    !eSignMeanings ||
    reason.length < 5 || reason.length > 2_000 ||
    !params.id || params.id.length > 255
  ) {
    return errorResponse(400, "VALIDATION_ERROR", "A valid user profile, version, group assignment, signature meanings, and reason are required.");
  }

  const requestBody = { id: params.id, version, fullName, departmentId, groupIds, eSignMeanings, reason };
  try {
    const result = await runIdempotentMutation(
      guard.context,
      "admin.users.update",
      requestBody,
      async (tx) => {
        const existing = await tx.appUser.findUnique({
          where: { id: params.id },
          select: userDirectorySelect,
        });
        if (!existing) {
          return { status: 404, body: { error: { code: "NOT_FOUND", message: "User was not found." } } };
        }
        if (existing.version !== version) {
          return { status: 409, body: { error: { code: "VERSION_CONFLICT", message: "This user record changed. Reload it and retry." } } };
        }

        const [department, groups] = await Promise.all([
          tx.department.findUnique({ where: { id: departmentId }, select: { id: true } }),
          tx.appGroup.findMany({ where: { id: { in: groupIds } }, select: { id: true } }),
        ]);
        if (!department) {
          return { status: 400, body: { error: { code: "INVALID_DEPARTMENT", message: "Selected department does not exist." } } };
        }
        if (groups.length !== groupIds.length) {
          return { status: 400, body: { error: { code: "INVALID_GROUP", message: "One or more selected groups do not exist." } } };
        }

        const changed = await tx.appUser.updateMany({
          where: { id: params.id, version: version as number },
          data: { fullName, departmentId, version: { increment: 1 } },
        });
        if (changed.count !== 1) {
          return { status: 409, body: { error: { code: "VERSION_CONFLICT", message: "This user record changed. Reload it and retry." } } };
        }
        await tx.userGroup.deleteMany({ where: { userId: params.id } });
        await tx.userGroup.createMany({
          data: groupIds.map((groupId) => ({ userId: params.id, groupId })),
        });
        await tx.userESignMeaning.deleteMany({ where: { userId: params.id } });
        if (eSignMeanings.length) {
          await tx.userESignMeaning.createMany({
            data: eSignMeanings.map((meaning) => ({ userId: params.id, meaning })),
          });
        }

        const updated = await tx.appUser.findUniqueOrThrow({
          where: { id: params.id },
          select: userDirectorySelect,
        });
        const groupIdsChanged =
          existing.groupMemberships.length !== groupIds.length ||
          existing.groupMemberships.some(({ groupId }) => !groupIds.includes(groupId));
        if (groupIdsChanged || existing.departmentId !== departmentId) {
          await revokeUserSessions(tx, params.id);
        }
        await appendAuthAudit(tx, {
          actorUserId: guard.context.actor.userId,
          actorFullName: guard.context.actor.fullName,
          action: "USER_MANAGEMENT",
          entityType: "USER",
          entityId: params.id,
          field: "profile",
          oldValue: {
            fullName: existing.fullName,
            departmentId: existing.departmentId,
            groupIds: existing.groupMemberships.map(({ groupId }) => groupId),
            eSignMeanings: existing.eSignMeanings.map(({ meaning }) => meaning),
            status: existing.status,
          },
          newValue: {
            fullName,
            departmentId,
            groupIds,
            eSignMeanings,
            status: existing.status,
          },
          reason,
        });
        return { status: 200, body: { user: toDirectoryUser(updated) } };
      },
    );
    if (result instanceof NextResponse) return result;
    return mutationResponse(result);
  } catch (error) {
    if (isDuplicateError(error)) {
      return errorResponse(409, "DUPLICATE_MEMBERSHIP", "The requested user relationships conflict with existing directory data.");
    }
    throw error;
  }
}

export async function POST(request: NextRequest, { params }: RouteContext): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "user.manage");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const action = body.action;
  const version = body.version;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const validActions: UserAction[] = ["LOCK", "UNLOCK", "DEACTIVATE", "REACTIVATE", "RESET_PASSWORD"];
  if (
    typeof action !== "string" || !validActions.includes(action as UserAction) ||
    !Number.isInteger(version) || (version as number) < 0 ||
    reason.length < 5 || reason.length > 2_000 ||
    !params.id || params.id.length > 255
  ) {
    return errorResponse(400, "VALIDATION_ERROR", "A valid user action, record version, and reason are required.");
  }

  const userAction = action as UserAction;
  const generatedPassword = userAction === "RESET_PASSWORD" ? temporaryPassword() : null;
  const passwordHash = generatedPassword ? await hashPasswordArgon2id(generatedPassword) : null;
  const historyId = generatedPassword ? randomUUID() : null;
  const requestBody = { id: params.id, action: userAction, version, reason };

  const result = await runIdempotentMutation(
    guard.context,
    `admin.users.${userAction.toLowerCase()}`,
    requestBody,
    async (tx) => {
      const existing = await tx.appUser.findUnique({
        where: { id: params.id },
        select: { id: true, userId: true, fullName: true, status: true, version: true },
      });
      if (!existing) {
        return { status: 404, body: { error: { code: "NOT_FOUND", message: "User was not found." } } };
      }
      if (existing.version !== version) {
        return { status: 409, body: { error: { code: "VERSION_CONFLICT", message: "This user record changed. Reload it and retry." } } };
      }

      const data: Prisma.AppUserUpdateManyMutationInput = {
        version: { increment: 1 },
      };
      let actionName: string;
      let field: string;
      let oldValue: Prisma.InputJsonValue;
      let newValue: Prisma.InputJsonValue;
      switch (userAction) {
        case "LOCK":
          data.status = AppUserStatus.LOCKED;
          data.lockedUntil = null;
          actionName = "ACCOUNT_LOCKED";
          field = "status";
          oldValue = existing.status;
          newValue = AppUserStatus.LOCKED;
          break;
        case "UNLOCK":
          data.status = AppUserStatus.ACTIVE;
          data.failedAttempts = 0;
          data.lockedUntil = null;
          actionName = "ACCOUNT_UNLOCKED";
          field = "status";
          oldValue = existing.status;
          newValue = AppUserStatus.ACTIVE;
          break;
        case "DEACTIVATE":
          data.status = AppUserStatus.DEACTIVATED;
          actionName = "USER_MANAGEMENT";
          field = "status";
          oldValue = existing.status;
          newValue = AppUserStatus.DEACTIVATED;
          break;
        case "REACTIVATE":
          data.status = AppUserStatus.ACTIVE;
          actionName = "USER_MANAGEMENT";
          field = "status";
          oldValue = existing.status;
          newValue = AppUserStatus.ACTIVE;
          break;
        case "RESET_PASSWORD":
          data.passwordHash = passwordHash!;
          data.mustChangePassword = true;
          data.passwordChangedAt = new Date();
          data.failedAttempts = 0;
          data.lockedUntil = null;
          actionName = "PASSWORD_CHANGE";
          field = "passwordHash";
          oldValue = "[ENCRYPTED_PREVIOUS]";
          newValue = "[ENCRYPTED_TEMPORARY]";
          break;
      }

      const changed = await tx.appUser.updateMany({
        where: { id: params.id, version: version as number },
        data,
      });
      if (changed.count !== 1) {
        return { status: 409, body: { error: { code: "VERSION_CONFLICT", message: "This user record changed. Reload it and retry." } } };
      }
      if (userAction === "RESET_PASSWORD" && passwordHash && historyId) {
        await tx.userPasswordHistory.create({
          data: { id: historyId, userId: params.id, passwordHash },
        });
      }
      if (userAction === "LOCK" || userAction === "DEACTIVATE" || userAction === "RESET_PASSWORD") {
        await revokeUserSessions(tx, params.id);
      }
      const updated = await tx.appUser.findUniqueOrThrow({
        where: { id: params.id },
        select: userDirectorySelect,
      });
      await appendAuthAudit(tx, {
        actorUserId: guard.context.actor.userId,
        actorFullName: guard.context.actor.fullName,
        action: actionName,
        entityType: userAction === "RESET_PASSWORD" ? "CREDENTIAL" : "USER",
        entityId: params.id,
        field,
        oldValue,
        newValue,
        reason,
      });

      const responseBody: Record<string, unknown> = { user: toDirectoryUser(updated) };
      if (generatedPassword) {
        responseBody.temporaryPasswordEncrypted = encryptIdempotentSecret(
          generatedPassword,
          guard.context.hmacKey,
        );
      }
      return { status: 200, body: responseBody as Prisma.InputJsonValue };
    },
  );
  if (result instanceof NextResponse) return result;
  return encryptedResponse(result, guard.context.hmacKey);
}
