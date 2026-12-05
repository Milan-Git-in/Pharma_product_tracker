import { AppRole, ESignMeaning, Prisma, PrismaClient } from "@prisma/client";
import type { AuthUserDto } from "./user";

export const userDirectorySelect = {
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
} satisfies Prisma.AppUserSelect;

export const groupDirectorySelect = {
  id: true,
  name: true,
  role: true,
  active: true,
  version: true,
  permissions: { select: { permission: true }, orderBy: { permission: "asc" as const } },
} satisfies Prisma.AppGroupSelect;

export type DirectoryUserRecord = Prisma.AppUserGetPayload<{ select: typeof userDirectorySelect }>;
export type DirectoryGroupRecord = Prisma.AppGroupGetPayload<{ select: typeof groupDirectorySelect }>;

const ROLE_PRIORITY: AppRole[] = ["ADMIN", "QA", "HOD", "INITIATOR"];

export class DirectoryLimitError extends Error {
  constructor() {
    super("The directory is larger than the supported response limit.");
    this.name = "DirectoryLimitError";
  }
}

export function toDirectoryUser(user: DirectoryUserRecord): AuthUserDto {
  const activeMemberships = user.groupMemberships.filter(({ group }) => group.active);
  const roleSet = new Set(activeMemberships.map(({ group }) => group.role));
  const permissions = new Set(
    activeMemberships.flatMap(({ group }) => group.permissions.map(({ permission }) => permission)),
  );
  return {
    id: user.id,
    userId: user.userId,
    fullName: user.fullName,
    departmentId: user.departmentId,
    status: user.status,
    groupIds: user.groupMemberships.map(({ groupId }) => groupId),
    roles: ROLE_PRIORITY.filter((role) => roleSet.has(role)),
    permissions: Array.from(permissions).sort(),
    eSignMeanings: user.eSignMeanings.map(({ meaning }) => meaning),
    failedAttempts: user.failedAttempts,
    mustChangePassword: user.mustChangePassword,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    passwordChangedAt: user.passwordChangedAt?.toISOString() ?? null,
    version: user.version,
  };
}

export function toDirectoryGroup(group: DirectoryGroupRecord) {
  return {
    id: group.id,
    name: group.name,
    role: group.role,
    active: group.active,
    permissions: group.permissions.map(({ permission }) => permission),
    version: group.version,
  };
}

async function getUsersAndGroups(tx: Prisma.TransactionClient | PrismaClient) {
  const [users, groups] = await Promise.all([
    tx.appUser.findMany({
      select: userDirectorySelect,
      orderBy: [{ userIdCanonical: "asc" }, { id: "asc" }],
      take: 10_001,
    }),
    tx.appGroup.findMany({
      select: groupDirectorySelect,
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: 2_001,
    }),
  ]);
  if (users.length > 10_000 || groups.length > 2_000) {
    throw new DirectoryLimitError();
  }
  return {
    users: users.map(toDirectoryUser),
    groups: groups.map(toDirectoryGroup),
  };
}

export async function getUserDirectory(tx: Prisma.TransactionClient | PrismaClient) {
  const [directory, departments] = await Promise.all([
    getUsersAndGroups(tx),
    tx.department.findMany({
      select: { id: true, code: true, name: true, active: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: 1_001,
    }),
  ]);
  if (departments.length > 1_000) {
    throw new DirectoryLimitError();
  }
  return {
    ...directory,
    departments,
  };
}

export async function getGroupDirectory(tx: Prisma.TransactionClient | PrismaClient) {
  return getUsersAndGroups(tx);
}

export function parseRole(value: unknown): AppRole | null {
  return typeof value === "string" && Object.values(AppRole).includes(value as AppRole)
    ? value as AppRole
    : null;
}

export function parseESignMeanings(value: unknown): ESignMeaning[] | null {
  if (!Array.isArray(value) || !value.every(
    (item) => typeof item === "string" && Object.values(ESignMeaning).includes(item as ESignMeaning),
  )) {
    return null;
  }
  return Array.from(new Set(value as ESignMeaning[]));
}

export function parseStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    return null;
  }
  const values = value.map((item) => item.trim());
  if (values.some((item) => item.length === 0 || item.length > 255)) {
    return null;
  }
  return Array.from(new Set(values));
}
