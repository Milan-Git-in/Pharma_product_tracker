import type { ApiResponse } from "@/domain/types";
import { apiMutation, apiRequest } from "./http-client";

export type DeliveryStatus = "ACTIVE" | "RETURNED";

export type DeliveryItem = {
  id: string;
  binderId: string;
  trayId: string | null;
  productName: string;
  strength: string;
  lotNo: string;
  batchNo: string;
  trayNumber: number | null;
};

export type Delivery = {
  id: string;
  code: string;
  status: DeliveryStatus;
  notes: string | null;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  items: DeliveryItem[];
};

export const deliveriesClient = {
  listDeliveries(filters?: { status?: DeliveryStatus; q?: string }): Promise<ApiResponse<{ deliveries: Delivery[]; generatedAt: string }>> {
    const params = new URLSearchParams();
    if (filters?.status) params.set("status", filters.status);
    if (filters?.q) params.set("q", filters.q);
    const qs = params.toString();
    return apiRequest<{ deliveries: Delivery[]; generatedAt: string }>(
      `/api/deliveries${qs ? `?${qs}` : ""}`,
      undefined,
      "DELIVERIES_FAILED",
    );
  },

  getDelivery(id: string): Promise<ApiResponse<Delivery>> {
    return apiRequest<Delivery>(`/api/deliveries/${encodeURIComponent(id)}`, undefined, "DELIVERY_FAILED");
  },

  createDelivery(input: {
    code: string;
    notes?: string;
    items: Array<{ ref?: string; binderId?: string; trayId?: string }>;
  }): Promise<ApiResponse<Delivery>> {
    return apiMutation("POST", "/api/deliveries", input, "DELIVERY_CREATE_FAILED");
  },

  updateDelivery(
    id: string,
    input: {
      code?: string;
      status?: DeliveryStatus;
      notes?: string | null;
      reason: string;
      expectedVersion?: number;
    },
  ): Promise<ApiResponse<Delivery>> {
    return apiMutation("PATCH", `/api/deliveries/${encodeURIComponent(id)}`, input, "DELIVERY_UPDATE_FAILED");
  },
};
