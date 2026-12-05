import type { Alert, ApiResponse, HoldClock } from "@/domain/types";
import { apiMutation, apiRequest } from "./http-client";

export type AlertsResponse = {
  alerts: Alert[];
  truncated: boolean;
  generatedAt: string;
};

export type HoldClocksResponse = {
  clocks: HoldClock[];
  truncated: boolean;
};

export const monitoringClient = {
  getAlerts(): Promise<ApiResponse<AlertsResponse>> {
    return apiRequest<AlertsResponse>("/api/alerts", undefined, "ALERTS_FAILED");
  },

  acknowledgeAlert(
    clockKey: string,
    remarks: string,
  ): Promise<ApiResponse<{ ack: { clockKey: string; ackBy: string; ackAt: string; ackRemarks: string } }>> {
    return apiMutation(
      "POST",
      "/api/alerts/ack",
      { clockKey, remarks },
      "ALERT_ACK_FAILED",
    );
  },
};
