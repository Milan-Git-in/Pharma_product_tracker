import type { ApiResponse } from "@/domain/types";
import { apiMutation, apiRequest } from "./http-client";

export type AqlOutcome = "PASS" | "FAIL";

export type AqlSampledTray = { trayId: string; trayNumber: number; vialsTaken: number };

export type AqlCheck = {
  id: string;
  binderId: string;
  outcome: AqlOutcome;
  sampledTrays: AqlSampledTray[];
  remarks: string | null;
  traysAffected: number;
  signedBy: string;
  signedByName: string;
  signedAt: string;
  undoneAt: string | null;
  undoneBy: string | null;
  undoneByName: string | null;
  createdAt: string;
};

export type AqlTraySummary = {
  trayId: string;
  trayNumber: number;
  stageId: string;
  stageName: string;
  inspectionStatus: "INSPECTED" | "UNINSPECTED" | "PARTIALLY_INSPECTED" | null;
  quantity: number | null;
  inspectedVialCount: number | null;
};

export type AqlStatus = {
  binder: { id: string; productName: string; strength: string; lotNo: string; batchNo: string };
  eligibility: {
    eligible: boolean;
    reason: string | null;
    trays: AqlTraySummary[];
    suggestedSampleTrayIds: string[];
  };
  checks: AqlCheck[];
};

export type AqlPendingBatch = {
  binderId: string;
  productName: string;
  strength: string;
  lotNo: string;
  batchNo: string;
  trayCount: number;
};

export type AqlSampleInput = { trayId: string; vialsTaken: number };

export const aqlClient = {
  getStatus(binderId: string): Promise<ApiResponse<AqlStatus>> {
    return apiRequest<AqlStatus>(`/api/aql?binderId=${encodeURIComponent(binderId)}`, undefined, "AQL_STATUS_FAILED");
  },

  listPending(): Promise<ApiResponse<AqlPendingBatch[]>> {
    return apiRequest<AqlPendingBatch[]>(`/api/aql/pending`, undefined, "AQL_PENDING_FAILED");
  },

  createCheck(input: {
    binderId: string;
    outcome: AqlOutcome;
    samples: AqlSampleInput[];
    remarks?: string;
    password: string;
  }): Promise<ApiResponse<{ check: AqlCheck }>> {
    return apiMutation("POST", "/api/aql", input, "AQL_CREATE_FAILED");
  },

  undoCheck(id: string, password: string): Promise<ApiResponse<{ check: AqlCheck }>> {
    return apiMutation("POST", `/api/aql/${encodeURIComponent(id)}/undo`, { password }, "AQL_UNDO_FAILED");
  },
};
