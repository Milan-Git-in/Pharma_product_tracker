import { randomUUID } from "node:crypto";
import { AppUserStatus, Prisma } from "@prisma/client";
import { appendAuthAudit } from "./audit";
import {
  ABSOLUTE_SESSION_MS,
  deriveSessionToken,
  hashSessionToken,
} from "./config";
import { revokeUserSessions } from "./session";
import { authUserInclude } from "./user";

export type AuthLoginCandidate = {
  id: string;
  passwordHash: string;
};

export type AuthLoginOutcome = {
  status: number;
  body: Prisma.InputJsonValue;
};

export async function executeLoginAttempt(
  tx: Prisma.TransactionClient,
  input: {
    candidate: AuthLoginCandidate | null;
    passwordMatches: boolean;
    idempotencyKey: string;
    hmacKey: Buffer;
  },
): Promise<AuthLoginOutcome> {
  const { candidate, passwordMatches, idempotencyKey, hmacKey } = input;
  if (!candidate) {
    return {
      status: 401,
      body: { error: { code: "AUTH_FAILED", message: "Invalid User ID or credentials." } },
    };
  }

  const user = await tx.appUser.findUnique({
    where: { id: candidate.id },
    include: authUserInclude,
  });
  if (!user || user.passwordHash !== candidate.passwordHash) {
    return {
      status: 409,
      body: { error: { code: "CREDENTIALS_CHANGED", message: "Credentials changed; retry sign-in." } },
    };
  }
  if (user.status === AppUserStatus.LOCKED) {
    return {
      status: 423,
      body: { error: { code: "ACCOUNT_LOCKED", message: "Account is locked due to excessive failed attempts." } },
    };
  }
  if (user.status !== AppUserStatus.ACTIVE) {
    return {
      status: 403,
      body: { error: { code: "ACCOUNT_INACTIVE", message: `Account is ${user.status.toLowerCase()}.` } },
    };
  }

  if (!passwordMatches) {
    const incremented = await tx.appUser.updateMany({
      where: {
        id: user.id,
        status: AppUserStatus.ACTIVE,
        passwordHash: candidate.passwordHash,
      },
      data: {
        failedAttempts: { increment: 1 },
        version: { increment: 1 },
      },
    });
    if (incremented.count !== 1) {
      return {
        status: 409,
        body: { error: { code: "CREDENTIALS_CHANGED", message: "Account changed; retry sign-in." } },
      };
    }

    const failedUser = await tx.appUser.findUniqueOrThrow({ where: { id: user.id } });
    if (failedUser.failedAttempts >= 5) {
      const locked = await tx.appUser.updateMany({
        where: {
          id: user.id,
          status: AppUserStatus.ACTIVE,
          failedAttempts: { gte: 5 },
        },
        data: {
          status: AppUserStatus.LOCKED,
          lockedUntil: null,
          version: { increment: 1 },
        },
      });
      if (locked.count === 1) {
        await revokeUserSessions(tx, user.id);
        await appendAuthAudit(tx, {
          actorUserId: failedUser.userId,
          actorFullName: failedUser.fullName,
          action: "ACCOUNT_LOCKED",
          entityId: failedUser.id,
          reason: "Exceeded maximum failed login attempts (5)",
          newValue: { failedAttempts: failedUser.failedAttempts },
        });
      }
    }

    return {
      status: 401,
      body: {
        error: {
          code: "AUTH_FAILED",
          message: `Invalid credentials. (${failedUser.failedAttempts} of 5 used)`,
        },
      },
    };
  }

  if (!user.groupMemberships.some((membership) => membership.group.active)) {
    return {
      status: 403,
      body: {
        error: {
          code: "NO_ACTIVE_GROUP",
          message: "This account has no active access group. Contact an administrator.",
        },
      },
    };
  }

  const now = new Date();
  const sessionId = randomUUID();
  const expiresAt = new Date(now.getTime() + ABSOLUTE_SESSION_MS);
  const sessionToken = deriveSessionToken(hmacKey, idempotencyKey, sessionId);

  await tx.appUser.update({
    where: { id: user.id },
    data: {
      failedAttempts: 0,
      lastLoginAt: now,
      version: { increment: 1 },
    },
  });
  await tx.authSession.create({
    data: {
      id: sessionId,
      userId: user.id,
      tokenHash: hashSessionToken(sessionToken),
      expiresAt,
      lastSeenAt: now,
    },
  });
  await appendAuthAudit(tx, {
    actorUserId: user.userId,
    actorFullName: user.fullName,
    action: "LOGIN",
    entityId: sessionId,
    reason: "User authenticated successfully",
    newValue: { sessionId },
  });

  return { status: 200, body: { sessionId } };
}
