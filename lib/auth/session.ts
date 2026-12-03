import { AppUserStatus, Prisma } from "@prisma/client";
import { withTx } from "../db/tx";
import {
  IDLE_SESSION_MS,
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

    const idleCutoff = new Date(now.getTime() - IDLE_SESSION_MS);
    const activeMemberships = session.user.groupMemberships.filter((membership) => membership.group.active);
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

    return {
      user: toAuthUserDto(session.user),
      expiresAt: session.expiresAt,
    };
  });
}
