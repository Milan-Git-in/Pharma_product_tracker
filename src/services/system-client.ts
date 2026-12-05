import type { ApiResponse, SecurityPolicy } from "@/domain/types";
import { apiMutation, apiRequest } from "./http-client";

export type SnapshotMeta = {
  id: string;
  at: string;
  type: "AUTO" | "MANUAL";
  counts: Record<string, number>;
  checksum: string;
  createdByUserId: string | null;
};

export type SnapshotDetail = SnapshotMeta & {
  verified: boolean;
  createdAt: string;
};

export type SystemStatus = {
  serverTime: string;
  uptimeSeconds: number;
  nodeVersion: string;
  environment: string;
  database: { status: "UP" | "DOWN"; latencyMs: number };
  backups: { latestAt: string | null; latestType: "AUTO" | "MANUAL" | null };
  checkedAt: string;
};

export type ServerTime = {
  now: string;
  nowMs: number;
  timezone: string;
};

export const systemClient = {
  getTime(): Promise<ApiResponse<ServerTime>> {
    return apiRequest<ServerTime>("/api/system/time", undefined, "TIME_FAILED");
  },

  getStatus(): Promise<ApiResponse<SystemStatus>> {
    return apiRequest<SystemStatus>("/api/system/status", undefined, "STATUS_FAILED");
  },

  getSecurityPolicy(): Promise<ApiResponse<{ policy: SecurityPolicy }>> {
    return apiRequest<{ policy: SecurityPolicy }>(
      "/api/system/security-policy",
      undefined,
      "SECURITY_POLICY_FAILED",
    );
  },

  updateSecurityPolicy(
    policy: SecurityPolicy,
    reason: string,
  ): Promise<ApiResponse<{ policy: SecurityPolicy }>> {
    return apiMutation(
      "PUT",
      "/api/system/security-policy",
      { policy, reason },
      "SECURITY_POLICY_UPDATE_FAILED",
    );
  },

  listBackups(): Promise<ApiResponse<{ snapshots: SnapshotMeta[]; autoIntervalMinutes: number }>> {
    return apiRequest<{ snapshots: SnapshotMeta[]; autoIntervalMinutes: number }>(
      "/api/system/backups",
      undefined,
      "BACKUPS_FAILED",
    );
  },

  createBackup(): Promise<ApiResponse<SnapshotMeta>> {
    return apiMutation<SnapshotMeta>("POST", "/api/system/backups", {}, "BACKUP_CREATE_FAILED");
  },

  getBackup(id: string): Promise<ApiResponse<SnapshotDetail>> {
    return apiRequest<SnapshotDetail>(
      `/api/system/backups/${encodeURIComponent(id)}`,
      undefined,
      "BACKUP_FAILED",
    );
  },

  restoreBackup(
    id: string,
    password: string,
  ): Promise<ApiResponse<{ restored: boolean; snapshotId: string; counts: Record<string, number> }>> {
    return apiMutation(
      "POST",
      `/api/system/backups/${encodeURIComponent(id)}/restore`,
      { password },
      "BACKUP_RESTORE_FAILED",
    );
  },
};
