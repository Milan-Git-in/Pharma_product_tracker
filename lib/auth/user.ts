import { AppRole, AppUserStatus, ESignMeaning, Prisma } from "@prisma/client";

export const authUserInclude = {
  groupMemberships: {
    include: {
      group: {
        include: {
          permissions: true,
        },
      },
    },
  },
  eSignMeanings: true,
} satisfies Prisma.AppUserInclude;

export type AuthUserRecord = Prisma.AppUserGetPayload<{ include: typeof authUserInclude }>;

export type AuthUserDto = {
  id: string;
  userId: string;
  fullName: string;
  departmentId: string;
  status: AppUserStatus;
  groupIds: string[];
  roles: AppRole[];
  permissions: string[];
  eSignMeanings: ESignMeaning[];
  failedAttempts: number;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
  version: number;
};

const ROLE_PRIORITY: AppRole[] = ["ADMIN", "QA", "HOD", "INITIATOR"];

export function toAuthUserDto(user: AuthUserRecord): AuthUserDto {
  const memberships = user.groupMemberships.filter((membership) => membership.group.active);
  const roles = new Set(memberships.map((membership) => membership.group.role));
  const permissions = new Set(
    memberships.flatMap((membership) => membership.group.permissions.map((item) => item.permission)),
  );

  return {
    id: user.id,
    userId: user.userId,
    fullName: user.fullName,
    departmentId: user.departmentId,
    status: user.status,
    groupIds: user.groupMemberships.map((membership) => membership.groupId),
    roles: ROLE_PRIORITY.filter((role) => roles.has(role)),
    permissions: Array.from(permissions).sort(),
    eSignMeanings: user.eSignMeanings.map((meaning) => meaning.meaning),
    failedAttempts: user.failedAttempts,
    mustChangePassword: user.mustChangePassword,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    passwordChangedAt: user.passwordChangedAt?.toISOString() ?? null,
    version: user.version,
  };
}

export function hasAuthPermission(
  user: AuthUserDto,
  permission: string,
  resourceDepartmentId?: string,
): boolean {
  if (user.status !== "ACTIVE") {
    return false;
  }

  const hasAdminGroup = user.roles.includes("ADMIN");
  const isOnlyAdminGroup = hasAdminGroup && user.groupIds.length === 1;
  if (
    isOnlyAdminGroup &&
    (permission.startsWith("binder.edit") || permission.startsWith("sign."))
  ) {
    return false;
  }
  if (permission === "movement.perform" && hasAdminGroup) {
    return true;
  }
  if (
    user.roles.includes("HOD") &&
    !hasAdminGroup &&
    resourceDepartmentId &&
    resourceDepartmentId !== user.departmentId
  ) {
    return false;
  }

  return user.permissions.includes("*") || user.permissions.includes(permission);
}
