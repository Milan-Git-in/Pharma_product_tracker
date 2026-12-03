import { AppRole, Prisma, PrismaClient, WorkflowStageKind } from "@prisma/client";
import { appendAuthAudit } from "../auth/audit";
import type { AuthUserDto } from "../auth/user";
import {
  SEED_HOLD_RULES,
  SEED_SECURITY_POLICY,
  SEED_SIGN_ROUTE,
  SEED_STAGES,
} from "../../src/config/seed";
import { defaultTerms, type TermsDictionary } from "../../src/config/terms";
import type {
  HoldRule,
  Role,
  SignRoute,
  SignRouteStep,
  WorkflowStage,
} from "../../src/domain/types";
import {
  validateHoldRules,
  validateSignRoute,
  validateWorkflowStages,
} from "../../src/domain/workflow";
import { getBarcodeFormats, getMastersDirectory, updateBarcodeFormats } from "../masters/masters";

type DbClient = PrismaClient | Prisma.TransactionClient;

export class ConfigValidationError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
    this.name = "ConfigValidationError";
  }
}

export type CompanyProfile = {
  companyName: string;
  divisionName: string;
  facilityCode: string;
  address: string;
};

const DEFAULT_COMPANY_PROFILE: CompanyProfile = {
  companyName: defaultTerms.companyName,
  divisionName: defaultTerms.divisionName,
  facilityCode: "FAC-BLR-01",
  address: "Plot 12-B, Cleanroom Park, Bangalore, KA, India",
};

function extractStageIdFromTrigger(trigger: string): string | null {
  if (trigger.startsWith("STAGE_ENTER:")) {
    return trigger.slice("STAGE_ENTER:".length) || null;
  }
  if (trigger.startsWith("STAGE_EXIT:")) {
    return trigger.slice("STAGE_EXIT:".length) || null;
  }
  return null;
}

export async function getWorkflowStages(db: DbClient): Promise<{ stages: WorkflowStage[]; version: number }> {
  const rows = await db.workflowStage.findMany({
    where: { active: true },
    include: {
      transitionsFrom: { select: { toStageId: true } },
      allowedRoles: { select: { role: true } },
    },
    orderBy: { order: "asc" },
  });

  if (rows.length === 0) {
    return { stages: SEED_STAGES, version: 1 };
  }

  const version = rows.reduce((max, r) => Math.max(max, r.version), 1);
  return {
    stages: rows.map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      order: row.order,
      remarksRequired: row.remarksRequired,
      nextStageIds: row.transitionsFrom.map((t) => t.toStageId),
      allowedRoles: row.allowedRoles.map((r) => r.role as Role),
    })),
    version,
  };
}

export async function updateWorkflowStages(
  tx: Prisma.TransactionClient,
  stages: WorkflowStage[],
  actor: AuthUserDto,
  reason: string,
): Promise<{ stages: WorkflowStage[]; version: number }> {
  const validation = validateWorkflowStages(stages);
  if (!validation.valid) {
    throw new ConfigValidationError("VALIDATION_ERROR", validation.errors.join(" "));
  }

  const { stages: oldStages, version: oldVersion } = await getWorkflowStages(tx);
  const nextVersion = oldVersion + 1;
  const normalized = stages.map((s, idx) => ({ ...s, order: idx + 1 }));
  const incomingIds = new Set(normalized.map((s) => s.id));

  // Clear transitions and role mappings for active stages before re-creating
  const existingActive = await tx.workflowStage.findMany({
    where: { active: true },
    select: { id: true },
  });
  const activeIds = existingActive.map((s) => s.id);
  if (activeIds.length > 0) {
    await tx.workflowTransition.deleteMany({
      where: {
        OR: [{ fromStageId: { in: activeIds } }, { toStageId: { in: activeIds } }],
      },
    });
    await tx.workflowStageRole.deleteMany({
      where: { stageId: { in: activeIds } },
    });
  }

  // Retire any active stage that is no longer in the incoming list
  const removedIds = activeIds.filter((id) => !incomingIds.has(id));
  if (removedIds.length > 0) {
    await tx.workflowStage.updateMany({
      where: { id: { in: removedIds } },
      data: { active: false, retiredAt: new Date() },
    });
  }

  // Upsert all incoming stages at nextVersion so @@unique([version, order]) never collides
  for (const stage of normalized) {
    await tx.workflowStage.upsert({
      where: { id: stage.id },
      create: {
        id: stage.id,
        name: stage.name.trim(),
        kind: stage.kind as WorkflowStageKind,
        order: stage.order,
        remarksRequired: Boolean(stage.remarksRequired),
        active: true,
        retiredAt: null,
        version: nextVersion,
      },
      update: {
        name: stage.name.trim(),
        kind: stage.kind as WorkflowStageKind,
        order: stage.order,
        remarksRequired: Boolean(stage.remarksRequired),
        active: true,
        retiredAt: null,
        version: nextVersion,
      },
    });
  }

  // Recreate transitions and allowed roles
  for (const stage of normalized) {
    if (stage.nextStageIds.length > 0) {
      await tx.workflowTransition.createMany({
        data: stage.nextStageIds.map((toStageId) => ({
          fromStageId: stage.id,
          toStageId,
        })),
        skipDuplicates: true,
      });
    }
    if (stage.allowedRoles.length > 0) {
      await tx.workflowStageRole.createMany({
        data: stage.allowedRoles.map((role) => ({
          stageId: stage.id,
          role: role as AppRole,
        })),
        skipDuplicates: true,
      });
    }
  }

  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "WORKFLOW_STAGES_UPDATED",
    entityType: "CONFIG",
    entityId: "WORKFLOW_STAGES",
    oldValue: oldStages as unknown as Prisma.InputJsonValue,
    newValue: normalized as unknown as Prisma.InputJsonValue,
    reason: `${reason} (Bumped to v${nextVersion})`,
  });

  return { stages: normalized, version: nextVersion };
}

export async function getHoldRules(db: DbClient): Promise<HoldRule[]> {
  const rows = await db.holdRule.findMany({
    orderBy: { id: "asc" },
  });

  if (rows.length === 0) {
    return SEED_HOLD_RULES;
  }

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    startTrigger: row.startTrigger,
    stopTrigger: row.stopTrigger,
    limitMinutes: row.limitMinutes,
    warnAtPercent: row.warnAtPercent,
    ...(row.productFilter ? { productFilter: row.productFilter } : {}),
    active: row.active,
  }));
}

export async function updateHoldRules(
  tx: Prisma.TransactionClient,
  rules: HoldRule[],
  actor: AuthUserDto,
  reason: string,
): Promise<{ rules: HoldRule[]; version: number }> {
  const { stages } = await getWorkflowStages(tx);
  const validation = validateHoldRules(rules, stages);
  if (!validation.valid) {
    throw new ConfigValidationError("VALIDATION_ERROR", validation.errors.join(" "));
  }

  const oldRules = await getHoldRules(tx);
  const activeStageIds = new Set(stages.map((s) => s.id));

  // Ensure referenced stages exist in WorkflowStage if currently only seeded in memory
  const existingStageCount = await tx.workflowStage.count({ where: { active: true } });
  if (existingStageCount === 0) {
    await updateWorkflowStages(tx, stages, actor, `${reason} (Initialize default workflow stages)`);
  }

  await tx.holdRule.deleteMany({});
  for (const rule of rules) {
    const startStageId = extractStageIdFromTrigger(rule.startTrigger);
    const stopStageId = extractStageIdFromTrigger(rule.stopTrigger);
    await tx.holdRule.create({
      data: {
        id: rule.id,
        name: rule.name.trim(),
        startTrigger: rule.startTrigger,
        stopTrigger: rule.stopTrigger,
        startStageId: startStageId && activeStageIds.has(startStageId) ? startStageId : null,
        stopStageId: stopStageId && activeStageIds.has(stopStageId) ? stopStageId : null,
        limitMinutes: rule.limitMinutes,
        warnAtPercent: rule.warnAtPercent,
        productFilter: rule.productFilter?.trim() || null,
        active: Boolean(rule.active),
      },
    });
  }

  const verRow = await tx.systemConfig.upsert({
    where: { key: "config_version_hold_rules" },
    create: { key: "config_version_hold_rules", value: { version: 2 }, version: 2, updatedByUserId: actor.userId },
    update: { version: { increment: 1 }, updatedByUserId: actor.userId },
    select: { version: true },
  });

  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "HOLD_RULES_UPDATED",
    entityType: "CONFIG",
    entityId: "HOLD_RULES",
    oldValue: oldRules as unknown as Prisma.InputJsonValue,
    newValue: rules as unknown as Prisma.InputJsonValue,
    reason: `${reason} (Bumped to v${verRow.version})`,
  });

  return { rules, version: verRow.version };
}

export async function getSignRoute(db: DbClient): Promise<SignRoute> {
  const latest = await db.signRouteStep.findFirst({
    orderBy: { routeVersion: "desc" },
    select: { routeVersion: true },
  });

  if (!latest) {
    return SEED_SIGN_ROUTE;
  }

  const steps = await db.signRouteStep.findMany({
    where: { routeVersion: latest.routeVersion },
    orderBy: { order: "asc" },
  });

  return {
    steps: steps.map((s): SignRouteStep => ({
      order: s.order,
      meaning: s.meaning,
      role: s.role as Role,
      required: s.required,
    })),
  };
}

export async function updateSignRoute(
  tx: Prisma.TransactionClient,
  route: SignRoute,
  actor: AuthUserDto,
  reason: string,
): Promise<{ route: SignRoute; version: number }> {
  const validation = validateSignRoute(route);
  if (!validation.valid) {
    throw new ConfigValidationError("VALIDATION_ERROR", validation.errors.join(" "));
  }

  const oldRoute = await getSignRoute(tx);
  const latest = await tx.signRouteStep.findFirst({
    orderBy: { routeVersion: "desc" },
    select: { routeVersion: true },
  });
  const nextVersion = (latest?.routeVersion ?? 0) + 1;

  const normalizedSteps = [...route.steps]
    .sort((a, b) => a.order - b.order)
    .map((s, idx) => ({ ...s, order: idx + 1 }));

  await tx.signRouteStep.createMany({
    data: normalizedSteps.map((step) => ({
      routeVersion: nextVersion,
      order: step.order,
      meaning: step.meaning,
      role: step.role as AppRole,
      required: Boolean(step.required),
    })),
  });

  const savedRoute: SignRoute = { steps: normalizedSteps };
  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "SIGN_ROUTE_UPDATED",
    entityType: "CONFIG",
    entityId: "SIGN_ROUTE",
    oldValue: oldRoute as unknown as Prisma.InputJsonValue,
    newValue: savedRoute as unknown as Prisma.InputJsonValue,
    reason: `${reason} (Bumped to v${nextVersion})`,
  });

  return { route: savedRoute, version: nextVersion };
}

export async function getSystemConfigValue<T>(db: DbClient, key: string, fallback: T): Promise<T> {
  const row = await db.systemConfig.findUnique({
    where: { key },
    select: { value: true },
  });
  if (!row || row.value === null || row.value === undefined) {
    return fallback;
  }
  return row.value as unknown as T;
}

export async function setSystemConfigValue<T>(
  tx: Prisma.TransactionClient,
  key: string,
  value: T,
  actor: AuthUserDto,
  auditAction: string,
  entityId: string,
  reason: string,
): Promise<T> {
  const oldRow = await tx.systemConfig.findUnique({ where: { key }, select: { value: true } });
  await tx.systemConfig.upsert({
    where: { key },
    create: {
      key,
      value: value as unknown as Prisma.InputJsonValue,
      version: 1,
      updatedByUserId: actor.userId,
    },
    update: {
      value: value as unknown as Prisma.InputJsonValue,
      version: { increment: 1 },
      updatedByUserId: actor.userId,
    },
  });

  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: auditAction,
    entityType: "CONFIG",
    entityId,
    oldValue: (oldRow?.value ?? null) as Prisma.InputJsonValue,
    newValue: value as unknown as Prisma.InputJsonValue,
    reason,
  });

  return value;
}

export async function getGeneralConfig(db: DbClient): Promise<{
  terms: TermsDictionary;
  company: CompanyProfile;
  storageDetail: string;
}> {
  const [terms, company, storageDetailObj] = await Promise.all([
    getSystemConfigValue<TermsDictionary>(db, "terms", defaultTerms),
    getSystemConfigValue<CompanyProfile>(db, "company_profile", DEFAULT_COMPANY_PROFILE),
    getSystemConfigValue<{ level: string }>(db, "storage_detail_level", { level: "cold_room_rack_pallet" }),
  ]);

  return {
    terms: { ...defaultTerms, ...terms },
    company: { ...DEFAULT_COMPANY_PROFILE, ...company },
    storageDetail: storageDetailObj.level || "cold_room_rack_pallet",
  };
}

export async function exportFullConfig(db: DbClient) {
  const [
    general,
    workflow,
    holdRules,
    signRoute,
    securityPolicy,
    barcodeFormats,
    masters,
  ] = await Promise.all([
    getGeneralConfig(db),
    getWorkflowStages(db),
    getHoldRules(db),
    getSignRoute(db),
    getSystemConfigValue(db, "security_policy", SEED_SECURITY_POLICY),
    getBarcodeFormats(db),
    getMastersDirectory(db),
  ]);

  return {
    app: "Product Tracking System (PTS) - Biopharma",
    version: "2.1.0",
    exportedAt: new Date().toISOString(),
    configuration: {
      terms: general.terms,
      company: general.company,
      workflow: workflow.stages,
      holdRules,
      signRoute,
      storageDetail: general.storageDetail,
      securityPolicy,
      barcodeFormats,
      masters,
    },
  };
}

export async function importFullConfig(
  tx: Prisma.TransactionClient,
  importData: Record<string, unknown>,
  actor: AuthUserDto,
  reason: string,
): Promise<{ imported: boolean; timestamp: string }> {
  const conf = importData.configuration as Record<string, unknown> | undefined;
  if (!conf || typeof conf !== "object") {
    throw new ConfigValidationError("INVALID_CONFIG", "Supplied JSON file does not contain a valid PTS configuration envelope.");
  }

  if (Array.isArray(conf.workflow)) {
    await updateWorkflowStages(tx, conf.workflow as WorkflowStage[], actor, `${reason} (Import workflow)`);
  }
  if (Array.isArray(conf.holdRules)) {
    await updateHoldRules(tx, conf.holdRules as HoldRule[], actor, `${reason} (Import hold rules)`);
  }
  if (conf.signRoute && typeof conf.signRoute === "object") {
    await updateSignRoute(tx, conf.signRoute as SignRoute, actor, `${reason} (Import sign route)`);
  }
  if (conf.terms && typeof conf.terms === "object") {
    await setSystemConfigValue(tx, "terms", conf.terms, actor, "TERMS_UPDATED", "TERMS", `${reason} (Import terms)`);
  }
  if (conf.company && typeof conf.company === "object") {
    await setSystemConfigValue(tx, "company_profile", conf.company, actor, "COMPANY_PROFILE_UPDATED", "COMPANY_PROFILE", `${reason} (Import company)`);
  }
  if (typeof conf.storageDetail === "string") {
    await setSystemConfigValue(tx, "storage_detail_level", { level: conf.storageDetail }, actor, "STORAGE_DETAIL_UPDATED", "STORAGE_DETAIL", `${reason} (Import storage detail)`);
  }
  if (Array.isArray(conf.barcodeFormats)) {
    await updateBarcodeFormats(tx, conf.barcodeFormats as never[], actor, `${reason} (Import barcode formats)`);
  }

  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "CONFIG_IMPORTED",
    entityType: "CONFIG",
    entityId: "SYSTEM_CONFIG",
    reason,
  });

  return { imported: true, timestamp: new Date().toISOString() };
}
