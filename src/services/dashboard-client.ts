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
  recentEvents: {
    id: string;
    type: string;
    remarks: string;
    at: string;
    by: string;
    actorName: string;
    productName: string;
    lotNo: string;
    batchNo: string;
  }[];
};

export const dashboardClient = {
  getSummary(): Promise<ApiResponse<DashboardSummary>> {
    return apiRequest<DashboardSummary>("/api/dashboard/summary", undefined, "DASHBOARD_FAILED");
  },
};
