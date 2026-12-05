import type { ApiResponse } from "@/domain/types";
import { apiMutation, apiRequest } from "./http-client";

export type ReportType =
  | "cold-room-inventory"
  | "movement-hold-time"
  | "active-users"
  | "batch"
  | "print-log";

export type ReportFilters = {
  from?: string;
  to?: string;
  departmentId?: string;
  userId?: string;
  locationId?: string;
  rackId?: string;
  binderId?: string;
};

export type ReportPerson = {
  userId: string;
  fullName: string;
  departmentId: string;
};

export type ReportEnvelope<T> = T & { checksum?: string };

function queryString(filters?: ReportFilters): string {
  if (!filters) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export const reportsClient = {
  getReport<T = unknown>(
    type: ReportType,
    filters?: ReportFilters,
  ): Promise<ApiResponse<ReportEnvelope<T>>> {
    const binderId = filters?.binderId;
    const rest = { ...filters };
    delete (rest as Record<string, unknown>).binderId;
    const qs = binderId
      ? `?binderId=${encodeURIComponent(binderId)}${queryString(rest) ? `&${queryString(rest).slice(1)}` : ""}`
      : queryString(rest);
    return apiRequest<ReportEnvelope<T>>(
      `/api/reports/${encodeURIComponent(type)}${qs}`,
      undefined,
      "REPORT_FAILED",
    );
  },

  /** Personnel options for the report "person" filter (URS URPT). */
  getPersons(): Promise<ApiResponse<{ persons: ReportPerson[] }>> {
    return apiRequest<{ persons: ReportPerson[] }>(
      "/api/reports/persons",
      undefined,
      "REPORT_PERSONS_FAILED",
    );
  },

  /** SPEC R5/R9: every screen/CSV/PDF render is recorded in the audit chain. */
  logPrint(
    reportType: string,
    format: "SCREEN" | "CSV" | "PDF",
    filters?: ReportFilters,
    checksum?: string,
  ): Promise<ApiResponse<{ logged: boolean }>> {
    return apiMutation(
      "POST",
      "/api/reports/print",
      { reportType, format, ...(filters ? { filters } : {}), ...(checksum ? { checksum } : {}) },
      "REPORT_PRINT_LOG_FAILED",
    );
  },
};
