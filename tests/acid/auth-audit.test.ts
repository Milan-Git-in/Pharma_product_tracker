import { randomBytes, randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, describe, expect, it } from "vitest";
import { appendAuthAudit, calculateAuditHash } from "../../lib/auth/audit";
import { verifyAuditChainInTransaction } from "../../lib/auth/audit-verification";
import { deriveSessionToken, hashSessionToken } from "../../lib/auth/config";
import { executeLoginAttempt } from "../../lib/auth/login";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL must be set for auth audit tests.");
}

const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });

class RollbackTestTransaction extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

describe("authentication audit chain", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("serializes linked entries and rolls audit state back with its business transaction", async () => {
    const suffix = randomUUID();
    const departmentId = `auth-audit-department-${suffix}`;
    const userId = `auth-audit-${suffix}`;

    let transactionError: unknown;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.department.create({
          data: { id: departmentId, code: `auth-audit-${suffix}`, name: "Auth audit test" },
        });
        await tx.appUser.create({
          data: {
            id: `auth-audit-user-${suffix}`,
            userId,
            userIdCanonical: userId.toLowerCase(),
            fullName: "Auth Audit Test",
            departmentId,
            passwordHash: "test-only",
          },
        });
        const priorAuditCount = await tx.auditEntry.count();

        await appendAuthAudit(tx, {
          actorUserId: userId,
          actorFullName: "Auth Audit Test",
          action: "LOGIN",
          entityId: `session-${suffix}-1`,
          reason: "Test first chain entry",
          newValue: { sessionId: `session-${suffix}-1` },
        });
        await appendAuthAudit(tx, {
          actorUserId: userId,
          actorFullName: "Auth Audit Test",
          action: "LOGOUT",
          entityId: `session-${suffix}-1`,
          reason: "Test second chain entry",
          newValue: { sessionId: `session-${suffix}-1` },
        });

        const entries = await tx.auditEntry.findMany({
          where: { entityId: `session-${suffix}-1` },
          orderBy: { seq: "asc" },
        });
        expect(entries).toHaveLength(2);
        expect(entries[1].previousHash).toBe(entries[0].hash);
        expect(calculateAuditHash(entries[0])).toBe(entries[0].hash);
        expect(calculateAuditHash(entries[1])).toBe(entries[1].hash);

        const head = await tx.auditChainHead.findUniqueOrThrow({ where: { id: 1 } });
        expect(head.lastEntrySeq).toBe(entries[1].seq);
        expect(head.currentHash).toBe(entries[1].hash);
        await expect(verifyAuditChainInTransaction(tx, 1)).resolves.toMatchObject({
          valid: true,
          entriesChecked: priorAuditCount + 2,
          lastSequence: entries[1].seq.toString(),
        });
        throw new RollbackTestTransaction();
      }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    } catch (error) {
      transactionError = error;
    }
    expect(transactionError).toBeInstanceOf(RollbackTestTransaction);

    expect(await prisma.department.findUnique({ where: { id: departmentId } })).toBeNull();
    expect(await prisma.auditEntry.count({ where: { entityId: `session-${suffix}-1` } })).toBe(0);
  });

  it("prevents the runtime role from mutating audit history or deleting the chain head", async () => {
    await expect(
      prisma.$executeRaw`UPDATE "AuditEntry" SET "reason" = 'tampered' WHERE false`,
    ).rejects.toThrow();
    await expect(
      prisma.$executeRaw`DELETE FROM "AuditEntry" WHERE false`,
    ).rejects.toThrow();
    await expect(
      prisma.$executeRaw`DELETE FROM "AuditChainHead" WHERE false`,
    ).rejects.toThrow();
  });

  it("commits login session, success reset, lockout, and audit entries as one unit", async () => {
    const suffix = randomUUID();
    const departmentId = `auth-login-department-${suffix}`;
    const activeUserId = `auth-login-${suffix}`;
    const lockedUserId = `auth-lockout-${suffix}`;
    const groupId = `auth-login-group-${suffix}`;
    const idempotencyKey = randomBytes(32).toString("base64url");
    const hmacKey = randomBytes(32);
    let sessionId = "";
    let transactionError: unknown;

    try {
      await prisma.$transaction(async (tx) => {
        await tx.department.create({
          data: { id: departmentId, code: `auth-login-${suffix}`, name: "Auth login test" },
        });
        await tx.appGroup.create({
          data: { id: groupId, name: `Auth login ${suffix}`, role: "INITIATOR" },
        });
        const activeUser = await tx.appUser.create({
          data: {
            id: `auth-login-user-${suffix}`,
            userId: activeUserId,
            userIdCanonical: activeUserId.toLowerCase(),
            fullName: "Auth Login Test",
            departmentId,
            passwordHash: "test-argon-hash",
            failedAttempts: 2,
          },
        });
        const lockedUser = await tx.appUser.create({
          data: {
            id: `auth-lockout-user-${suffix}`,
            userId: lockedUserId,
            userIdCanonical: lockedUserId.toLowerCase(),
            fullName: "Auth Lockout Test",
            departmentId,
            passwordHash: "test-argon-hash",
            failedAttempts: 4,
          },
        });
        await tx.userGroup.create({ data: { userId: activeUser.id, groupId } });

        const login = await executeLoginAttempt(tx, {
          candidate: { id: activeUser.id, passwordHash: activeUser.passwordHash },
          passwordMatches: true,
          idempotencyKey,
          hmacKey,
        });
        expect(login.status).toBe(200);
        const loginBody: unknown = login.body;
        if (
          !isRecord(loginBody) ||
          typeof loginBody.sessionId !== "string"
        ) {
          throw new Error("Login did not return its internal session reference.");
        }
        sessionId = loginBody.sessionId;

        const token = deriveSessionToken(hmacKey, idempotencyKey, sessionId);
        const session = await tx.authSession.findUniqueOrThrow({ where: { id: sessionId } });
        expect(session.tokenHash).toBe(hashSessionToken(token));
        expect(session.tokenHash).not.toBe(token);
        expect(JSON.stringify(loginBody)).not.toContain(token);
        expect((await tx.appUser.findUniqueOrThrow({ where: { id: activeUser.id } })).failedAttempts).toBe(0);

        const lockout = await executeLoginAttempt(tx, {
          candidate: { id: lockedUser.id, passwordHash: lockedUser.passwordHash },
          passwordMatches: false,
          idempotencyKey: randomBytes(32).toString("base64url"),
          hmacKey,
        });
        expect(lockout.status).toBe(401);
        const locked = await tx.appUser.findUniqueOrThrow({ where: { id: lockedUser.id } });
        expect(locked.status).toBe("LOCKED");
        expect(locked.failedAttempts).toBe(5);

        await expect(verifyAuditChainInTransaction(tx, 1)).resolves.toMatchObject({ valid: true });
        throw new RollbackTestTransaction();
      });
    } catch (error) {
      transactionError = error;
    }

    expect(transactionError).toBeInstanceOf(RollbackTestTransaction);
    expect(await prisma.appUser.findUnique({ where: { userId: activeUserId } })).toBeNull();
    expect(await prisma.authSession.findUnique({ where: { id: sessionId } })).toBeNull();
    expect(await prisma.auditEntry.count({ where: { entityId: sessionId } })).toBe(0);
  });
});
