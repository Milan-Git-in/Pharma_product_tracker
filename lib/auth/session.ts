import { AppUserStatus, Prisma } from "@prisma/client";
import { withTx } from "../db/tx";
import { getSystemConfigValue } from "../config/workflow";
import { SEED_SECURITY_POLICY } from "../../src/config/seed";
import type { SecurityPolicy } from "../../src/domain/types";
import {
  SESSION_TOUCH_INTERVAL_MS,
  hashSessionToken,
  sessionTouchIsDue,
} from "./config";
import { authUserInclude, AuthUserDto, toAuthUserDto } from "./user";

export type ResolvedAuthSession = {
  user: AuthUserDto;
  expiresAt: Date;
};

export async function revokeUserSessions(
  tx: Prisma.TransactionClient,
  userId: string,
  at = new Date(),
): Promise<void> {
  await tx.authSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: at },
  });
}

export async function resolveAuthSession(token: string, now = new Date()): Promise<ResolvedAuthSession | null> {
  const tokenHash = hashSessionToken(token);
  return withTx(async (tx) => {
    const session = await tx.authSession.findUnique({
      where: { tokenHash },
      include: { user: { include: authUserInclude } },
    });

    if (!session || session.revokedAt) {
      return null;
    }

    const [policy, activeMemberships] = await Promise.all([
      getSystemConfigValue<SecurityPolicy>(tx, "security_policy", SEED_SECURITY_POLICY),
      Promise.resolve(session.user.groupMemberships.filter((membership) => membership.group.active)),
    ]);
    const idleMs = Math.min(Math.max(policy.idleLockMinutes, 1), 24 * 60) * 60 * 1000;
    const idleCutoff = new Date(now.getTime() - idleMs);
    const passwordExpired =
      policy.expiryDays > 0 &&
      session.user.passwordChangedAt !== null &&
      now.getTime() - session.user.passwordChangedAt.getTime() > policy.expiryDays * 86_400_000;
    const invalid =
      session.expiresAt <= now ||
      session.lastSeenAt <= idleCutoff ||
      session.user.status !== AppUserStatus.ACTIVE ||
      activeMemberships.length === 0;

    if (invalid) {
      await tx.authSession.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: now },
      });
      return null;
    }

    if (sessionTouchIsDue(session.lastSeenAt, now)) {
      await tx.authSession.updateMany({
        where: {
          id: session.id,
          revokedAt: null,
          lastSeenAt: { lte: new Date(now.getTime() - SESSION_TOUCH_INTERVAL_MS) },
        },
        data: { lastSeenAt: now },
      });
    }

    const dto = toAuthUserDto(session.user);
    if (passwordExpired) dto.mustChangePassword = true;
    return {
      user: dto,
      expiresAt: session.expiresAt,
    };
  });
}
