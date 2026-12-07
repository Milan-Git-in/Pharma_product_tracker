import type {
  ApiResponse,
  Binder,
  BinderTraceData,
  Equipment,
  NewBinderData,
  ProductTray,
  Role,
  StorageCrate,
} from "@/domain/types";
import { createIdempotencyKey, getCsrfCookie } from "./auth-client";

async function request<T>(path: string, init?: RequestInit): Promise<ApiResponse<T>> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    return {
      ok: false,
      error: { code: "NETWORK_ERROR", message: "The binder & movement service could not be reached." },
    };
  }

  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    return {
      ok: false,
      error: { code: "INVALID_RESPONSE", message: "The binder & movement service returned invalid data." },
    };
  }

  if (!response.ok) {
    const error = (payload as { error?: { code?: string; message?: string } })?.error;
    return {
      ok: false,
      error: {
        code: error?.code || "BINDER_REQUEST_FAILED",
        message: error?.message || "The binder & movement request failed.",
      },
    };
  }

  const data = (payload as { data?: T })?.data;
  if (data === undefined) {
    return {
      ok: false,
      error: { code: "INVALID_RESPONSE", message: "The binder & movement service omitted its response data." },
    };
  }
  return { ok: true, data };
}

function mutation<T>(
  method: "POST" | "PATCH",
  path: string,
  body: unknown,
  idempotencyKey = createIdempotencyKey(),
): Promise<ApiResponse<T>> {
  const csrfToken = getCsrfCookie();
  if (!csrfToken) {
    return Promise.resolve({
      ok: false,
      error: { code: "CSRF_TOKEN_MISSING", message: "The session CSRF token is unavailable. Refresh and retry." },
    } satisfies ApiResponse<never>);
  }
  return request<T>(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify(body),
  });
}

export const bindersClient = {
  getBinders(): Promise<ApiResponse<Binder[]>> {
    return request<Binder[]>("/api/binders");
  },

  getBinderDetailBootstrap(
    preferredBinderId?: string,
  ): Promise<ApiResponse<{ binders: Binder[]; trace: BinderTraceData | null }>> {
    const qs = preferredBinderId ? `?binderId=${encodeURIComponent(preferredBinderId)}` : "";
    return request(`/api/binders/detail-bootstrap${qs}`);
  },

  getBinderTrace(id: string): Promise<ApiResponse<BinderTraceData>> {
    return request<BinderTraceData>(`/api/binders/${encodeURIComponent(id)}/trace`);
  },

  createBinder(payload: NewBinderData): Promise<ApiResponse<{ binder: Binder }>> {
    return mutation("POST", "/api/binders", payload);
  },

  issueTrayBarcodes(
    id: string,
    trayCount: number,
    reason: string,
    capacity?: number,
  ): Promise<ApiResponse<{ binder: Binder; trays: ProductTray[] }>> {
    return mutation("POST", `/api/binders/${encodeURIComponent(id)}/trays`, {
      trayCount,
      reason,
      capacity,
    });
  },

  issueBinderBarcode(
    id: string,
    reason: string,
  ): Promise<ApiResponse<{ binder: Binder }>> {
    return mutation("POST", `/api/binders/${encodeURIComponent(id)}/barcode`, { reason });
  },

  reissueLegacyTrayBarcodes(
    id: string,
    reason: string,
    idempotencyKey?: string,
  ): Promise<ApiResponse<{
    reissuedCount: number;
    labels: Array<{ trayId: string; oldBarcode: string; newBarcode: string }>;
    trays: ProductTray[];
  }>> {
    return mutation(
      "POST",
      `/api/binders/${encodeURIComponent(id)}/trays/reissue`,
      { reason },
      idempotencyKey,
    );
  },

  moveTray(
    trayId: string,
    movement: {
      nextStageId: string;
      actingRole: Role;
      expectedVersion: number;
      remarks: string;
      locationId: string;
      equipmentId?: string;
      rackId?: string;
      confirmedCrateId?: string;
      dilutionVialCount?: number;
      inspectedVialCount?: number;
      uninspectedVialCount?: number;
    },
  ): Promise<ApiResponse<{ tray: ProductTray; durationMs: number }>> {
    return mutation("POST", `/api/trays/${encodeURIComponent(trayId)}/move`, movement);
  },

  updateTrayStorage(
    id: string,
    updates: Pick<ProductTray, "quantity" | "creationDate" | "expirationDate" | "inspectionStatus" | "crateId">,
    reason: string,
  ): Promise<ApiResponse<{ tray: ProductTray }>> {
    return mutation("PATCH", `/api/trays/${encodeURIComponent(id)}`, { updates, reason });
  },

  updateHoldLimit(
    id: string,
    holdLimitMinutes: number | null,
    reason: string,
    expectedVersion?: number,
  ): Promise<ApiResponse<{ binder: Binder }>> {
    return mutation("PATCH", `/api/binders/${encodeURIComponent(id)}`, {
      holdLimitMinutes,
      reason,
      ...(expectedVersion !== undefined ? { expectedVersion } : {}),
    });
  },

  getEquipment(): Promise<ApiResponse<Equipment[]>> {
    return request<Equipment[]>("/api/equipment");
  },

  moveStorageCrate(
    crateId: string,
    destination: { rowId?: string; locationId?: string },
    reason: string,
  ): Promise<ApiResponse<{ crate: StorageCrate }>> {
    return mutation("POST", `/api/storage/crates/${encodeURIComponent(crateId)}/move`, {
      destination,
      reason,
    });
  },

  updateStorageCrateContents(
    crateId: string,
    changes: { addTrayIds: string[]; removeTrayIds: string[] },
    reason: string,
  ): Promise<ApiResponse<{ added: ProductTray[]; removed: ProductTray[] }>> {
    return mutation("POST", `/api/storage/crates/${encodeURIComponent(crateId)}/contents`, {
      ...changes,
      reason,
    });
  },
};
