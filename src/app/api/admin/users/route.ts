import { randomBytes, randomUUID } from "node:crypto";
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
import { requireSession } from "../../../../../lib/auth/require-session";
import {
  DirectoryLimitError,
  getUserDirectory,
  parseESignMeanings,
  parseStringArray,
  toDirectoryUser,
} from "../../../../../lib/auth/directory";
import { decryptIdempotentSecret, encryptIdempotentSecret } from "../../../../../lib/auth/secret-response";
import { hashPasswordArgon2id } from "../../../../../lib/auth/password";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isDuplicateError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function makeTemporaryPassword(): string {
  return `Temp#9${randomBytes(24).toString("base64url")}`;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request, "user.manage");
  if (!auth.ok) return auth.response;

  try {
    const directory = await getUserDirectory(prisma);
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
  const guard = await authorizeAdminMutation(request, "user.manage");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const userId = typeof body.userId === "string" ? body.userId.trim() : "";
  const fullName = typeof body.fullName === "string" ? body.fullName.trim() : "";
  const departmentId = typeof body.departmentId === "string" ? body.departmentId.trim() : "";
  const groupIds = parseStringArray(body.groupIds);
  const eSignMeanings = body.eSignMeanings === undefined ? [] : parseESignMeanings(body.eSignMeanings);
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";

  if (
    !userId || userId.length > 255 ||
    !fullName || fullName.length > 255 ||
    !departmentId || departmentId.length > 255 ||
    !groupIds || groupIds.length === 0 ||
    !eSignMeanings ||
    reason.length < 5 || reason.length > 2_000
  ) {
    return errorResponse(400, "VALIDATION_ERROR", "User ID, full name, department, at least one group, valid signature meanings, and a reason of at least five characters are required.");
  }

  const id = `u-${randomUUID()}`;
  const temporaryPassword = makeTemporaryPassword();
  const passwordHash = await hashPasswordArgon2id(temporaryPassword);
  const historyId = randomUUID();
  const requestBody = { userId, fullName, departmentId, groupIds, eSignMeanings, reason };

  try {
    const result = await runIdempotentMutation(
      guard.context,
      "admin.users.create",
      requestBody,
      async (tx) => {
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

        const canonicalUserId = userId.toLowerCase();
        const user = await tx.appUser.create({
          data: {
            id,
            userId,
            userIdCanonical: canonicalUserId,
            fullName,
            departmentId,
            passwordHash,
            mustChangePassword: true,
            passwordChangedAt: new Date(),
            groupMemberships: { create: groupIds.map((groupId) => ({ groupId })) },
            eSignMeanings: { create: eSignMeanings.map((meaning) => ({ meaning })) },
            passwordHistory: { create: [{ id: historyId, passwordHash }] },
          },
          select: {
            id: true,
            userId: true,
            fullName: true,
            departmentId: true,
            status: true,
            failedAttempts: true,
            mustChangePassword: true,
            lastLoginAt: true,
            passwordChangedAt: true,
            version: true,
            groupMemberships: {
              select: {
                groupId: true,
                group: {
                  select: {
                    active: true,
                    role: true,
                    permissions: { select: { permission: true } },
                  },
                },
              },
            },
            eSignMeanings: { select: { meaning: true } },
          },
        });

        await appendAuthAudit(tx, {
          actorUserId: guard.context.actor.userId,
          actorFullName: guard.context.actor.fullName,
          action: "USER_MANAGEMENT",
          entityType: "USER",
          entityId: user.id,
          reason,
          newValue: {
            userId: user.userId,
            fullName: user.fullName,
            departmentId: user.departmentId,
            groupIds,
            eSignMeanings,
            status: user.status,
          },
        });

        const encryptedPassword = encryptIdempotentSecret(temporaryPassword, guard.context.hmacKey);
        return {
          status: 201,
          body: {
            user: toDirectoryUser(user),
            temporaryPasswordEncrypted: encryptedPassword,
          },
        };
      },
    );
    if (result instanceof NextResponse) return result;

    const storedBody = result.body;
    if (
      result.status === 201 &&
      typeof storedBody === "object" &&
      storedBody !== null &&
      "temporaryPasswordEncrypted" in storedBody
    ) {
      const { temporaryPasswordEncrypted, ...data } = storedBody as {
        temporaryPasswordEncrypted: { version: 1; iv: string; tag: string; ciphertext: string };
        user: unknown;
      };
      return NextResponse.json({
        ok: true,
        data: {
          ...data,
          temporaryPassword: decryptIdempotentSecret(temporaryPasswordEncrypted, guard.context.hmacKey),
        },
      }, { status: result.status, headers: { "Cache-Control": "no-store" } });
    }
    return mutationResponse(result);
  } catch (error) {
    if (isDuplicateError(error)) {
      return errorResponse(409, "DUPLICATE_USER_ID", "That user ID is already in use or permanently retired.");
    }
    throw error;
  }
}
