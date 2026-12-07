import type { ApiResponse } from "@/domain/types";
import { apiRequest } from "./http-client";

export type DashboardOpenExcursion = {
  id: string;
  trayId: string;
  trayNumber: number;
  binderId: string;
  productName: string;
  lotNo: string;
  batchNo: string;
  startedAt: string;
  startedBy: string;
  startedByName: string;
  remarks: string;
};

export type DashboardSummary = {
  generatedAt: string;
  totals: {
    batches: number;
    trays: number;
    traysInColdRooms: number;
    traysOutsideColdRooms: number;
    openExcursions: number;
    movementsToday: number;
  };
  openExcursions: DashboardOpenExcursion[];
  movementMixToday: { type: string; count: number }[];
  hourlyMovements: { hour: string; count: number }[];
  timeOutsideToday: { excursionCount: number; totalMs: number };
  rooms: { key: string; label: string; count: number; level: "OK" | "WARNING" | "EXCEEDED" }[];
  stageHealth: Record<string, "OK" | "WARNING" | "EXCEEDED">;
  holdClockBuckets: Record<
    "daily" | "weekly" | "monthly" | "tillDate",
    { OK: number; WARNING: number; EXCEEDED: number; total: number }
  >;
  recentEvents: {
    id: string;
    type: string;
    remarks: string;
    at: string;
    by: string;
    actorName: string;
    trayId: string | null;
    transition: string;
    locationName: string;
    productName: string;
    lotNo: string;
    batchNo: string;
  }[];
};

export const dashboardClient = {
  getSummary(actorUserId?: string): Promise<ApiResponse<DashboardSummary>> {
    const qs = actorUserId ? `?by=${encodeURIComponent(actorUserId)}` : "";
    return apiRequest<DashboardSummary>(`/api/dashboard/summary${qs}`, undefined, "DASHBOARD_FAILED");
  },
};
