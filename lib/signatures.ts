import { randomUUID } from "node:crypto";
import { ESignMeaning, Prisma, PrismaClient } from "@prisma/client";
import { appendAuthAudit } from "./auth/audit";
import type { AuthUserDto } from "./auth/user";
import { verifyPasswordArgon2id } from "./auth/password";
import { getSignRoute } from "./config/workflow";
import type { Signature } from "../src/domain/types";

type DbClient = PrismaClient | Prisma.TransactionClient;

export class SignatureError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
    this.name = "SignatureError";
  }
}

const MEANING_PERMISSION: Record<ESignMeaning, string> = {
  INITIATOR: "sign.initiator",
  REVIEW: "sign.review",
  APPROVAL: "sign.approval",
};

export function signaturePermission(meaning: ESignMeaning): string {
  return MEANING_PERMISSION[meaning];
}

function mapSignature(row: {
  id: string;
  binderId: string;
  meaning: ESignMeaning;
  signerUserId: string;
  signerFullName: string;
  at: Date;
}): Signature {
  return {
    id: row.id,
    binderId: row.binderId,
    meaning: row.meaning,
    signerUserId: row.signerUserId,
    signerFullName: row.signerFullName,
    at: row.at.toISOString(),
  };
}

export async function getBinderSignatures(db: DbClient, binderId: string): Promise<Signature[]> {
  const rows = await db.signature.findMany({
    where: { binderId },
    orderBy: [{ at: "asc" }, { id: "asc" }],
    take: 500,
  });
  return rows.map(mapSignature);
}

export type SignRouteStatus = {
  steps: Array<{
    order: number;
    meaning: ESignMeaning;
    role: string;
    required: boolean;
    signed: boolean;
    signerName?: string;
    signedAt?: string;
  }>;
  complete: boolean;
};

/** Route progress for a binder, used by dashboards and the sign dialog. */
export async function getBinderSignRouteStatus(
  db: DbClient,
  binderId: string,
): Promise<SignRouteStatus> {
  const [route, signatures] = await Promise.all([getSignRoute(db), getBinderSignatures(db, binderId)]);
  const signedByMeaning = new Map(signatures.map((s) => [s.meaning, s]));
  const steps = route.steps.map((step) => {
    const signature = signedByMeaning.get(step.meaning);
    return {
      order: step.order,
      meaning: step.meaning,
      role: step.role,
      required: step.required,
      signed: Boolean(signature),
      ...(signature ? { signerName: signature.signerFullName, signedAt: signature.at } : {}),
    };
  });
  return {
    steps,
    complete: steps.every((step) => !step.required || step.signed),
  };
}

export type PendingSignatureItem = {
  binderId: string;
  productName: string;
  strength: string;
  lotNo: string;
  batchNo: string;
  stageName: string;
  createdAt: string;
  locked: boolean;
  route: SignRouteStatus;
};

/** Binders at a final stage whose sign route is incomplete (dashboard queue). */
export async function getPendingSignatures(
  db: DbClient,
  options: { departmentId?: string; limit?: number } = {},
): Promise<PendingSignatureItem[]> {
  const route = await getSignRoute(db);
  const requiredMeanings = route.steps.filter((s) => s.required).map((s) => s.meaning);
  if (requiredMeanings.length === 0) return [];

  const binders = await db.binder.findMany({
    where: {
      locked: false,
      stage: { kind: "END" },
      ...(options.departmentId ? { departmentId: options.departmentId } : {}),
      signatures: { none: { meaning: { in: requiredMeanings } } },
    },
    orderBy: { updatedAt: "asc" },
    take: options.limit ?? 50,
    select: {
      id: true,
      productName: true,
      strength: true,
      lotNo: true,
      batchNo: true,
      createdAt: true,
      locked: true,
      stage: { select: { name: true } },
    },
  });

  const items: PendingSignatureItem[] = [];
  for (const binder of binders) {
    const status = await getBinderSignRouteStatus(db, binder.id);
    if (status.complete) continue;
    items.push({
      binderId: binder.id,
      productName: binder.productName,
      strength: binder.strength,
      lotNo: binder.lotNo,
      batchNo: binder.batchNo,
      stageName: binder.stage.name,
      createdAt: binder.createdAt.toISOString(),
      locked: binder.locked,
      route: status,
    });
  }
  return items;
}

/**
 * Apply an electronic signature to a binder (SPEC R8, 21 CFR Part 11).
 * Runs inside the caller's idempotent transaction.
 */
export async function signBinder(
  tx: Prisma.TransactionClient,
  binderId: string,
  meaning: ESignMeaning,
  password: string,
  actor: AuthUserDto,
): Promise<{ signature: Signature; route: SignRouteStatus }> {
  if (!Object.values(ESignMeaning).includes(meaning)) {
    throw new SignatureError("INVALID_MEANING", "Select a valid signature meaning.");
  }
  if (typeof password !== "string" || password.length === 0) {
    throw new SignatureError("PASSWORD_REQUIRED", "Re-enter your password to sign.");
  }

  const binder = await tx.binder.findUnique({
    where: { id: binderId },
    include: { stage: { select: { kind: true, name: true } } },
  });
  if (!binder) {
    throw new SignatureError("NOT_FOUND", `Binder with ID ${binderId} not found.`, 404);
  }
  if (binder.locked) {
    throw new SignatureError("BINDER_LOCKED", "This record is locked and read-only.", 409);
  }
  if (binder.stage.kind !== "END") {
    throw new SignatureError(
      "SIGN_OFF_NOT_OPEN",
      "Electronic sign-off opens when the batch reaches a final (END) workflow stage.",
      409,
    );
  }

  const signer = await tx.appUser.findUnique({
    where: { userId: actor.userId },
    select: { id: true, userId: true, fullName: true, passwordHash: true, status: true },
  });
  if (!signer || signer.status !== "ACTIVE") {
    throw new SignatureError("SIGNER_INACTIVE", "The signing account is not active.", 403);
  }

  const passwordOk = await verifyPasswordArgon2id(password, signer.passwordHash);
  if (!passwordOk) {
    await appendAuthAudit(tx, {
      actorUserId: actor.userId,
      actorFullName: actor.fullName,
      action: "SIGNATURE_REJECTED",
      entityType: "BINDER",
      entityId: binderId,
      reason: "Electronic signature password verification failed",
      newValue: { meaning },
    });
    throw new SignatureError("AUTH_FAILED", "Password verification failed. Signature not applied.", 401);
  }

  const meaningRecord = await tx.userESignMeaning.findUnique({
    where: { userId_meaning: { userId: signer.id, meaning } },
    select: { meaning: true },
  });
  if (!meaningRecord) {
    throw new SignatureError(
      "MEANING_NOT_GRANTED",
      `Your account is not granted the ${meaning} signature meaning.`,
      403,
    );
  }

  const route = await getSignRoute(tx);
  const step = route.steps.find((s) => s.meaning === meaning);
  if (!step) {
    throw new SignatureError("ROUTE_NOT_CONFIGURED", "No sign-route step exists for this meaning.", 409);
  }
  if (!actor.roles.includes(step.role)) {
    throw new SignatureError(
      "ROLE_MISMATCH",
      `The ${meaning} signature requires the ${step.role} role.`,
      403,
    );
  }

  const existing = await tx.signature.findMany({
    where: { binderId },
    select: { meaning: true, signerUserId: true },
  });
  if (existing.some((s) => s.signerUserId === actor.userId)) {
    throw new SignatureError(
      "SIGNER_ALREADY_SIGNED",
      "One person may not apply more than one signature meaning on the same record.",
      409,
    );
  }
  if (existing.some((s) => s.meaning === meaning)) {
    throw new SignatureError("ALREADY_SIGNED", `The ${meaning} signature is already applied.`, 409);
  }
  const pendingRequired = route.steps.filter(
    (s) =>
      s.required &&
      s.order < step.order &&
      !existing.some((e) => e.meaning === s.meaning),
  );
  if (pendingRequired.length > 0) {
    throw new SignatureError(
      "ROUTE_ORDER",
      `Complete earlier required signatures first (${pendingRequired.map((s) => s.meaning).join(", ")}).`,
      409,
    );
  }

  const latestRouteVersion = await tx.signRouteStep.findFirst({
    orderBy: { routeVersion: "desc" },
    select: { routeVersion: true },
  });

  const now = new Date();
  const signature = await tx.signature.create({
    data: {
      id: randomUUID(),
      binderId,
      meaning,
      signerUserId: actor.userId,
      signerFullName: actor.fullName,
      at: now,
      routeVersion: latestRouteVersion?.routeVersion ?? null,
      routeStepOrder: step.order,
    },
  });

  const routeAfter = await getBinderSignRouteStatus(tx, binderId);
  if (routeAfter.complete) {
    await tx.binder.update({
      where: { id: binderId },
      data: { locked: true, version: { increment: 1 } },
    });
  }

  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "BINDER_SIGNED",
    entityType: "BINDER",
    entityId: binderId,
    newValue: {
      signatureId: signature.id,
      meaning,
      signerUserId: actor.userId,
      routeVersion: latestRouteVersion?.routeVersion ?? null,
      routeStepOrder: step.order,
      signedAt: now.toISOString(),
      routeComplete: routeAfter.complete,
    } as unknown as Prisma.InputJsonValue,
    reason: `21 CFR Part 11 electronic signature — ${meaning} on ${binder.productName} (Lot ${binder.lotNo}, Batch ${binder.batchNo})`,
  });

  return { signature: mapSignature(signature), route: routeAfter };
}
