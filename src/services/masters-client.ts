import type {
  ApiResponse,
  BarcodeFormat,
  Binder,
  Department,
  Location,
  Pallet,
  ProductTray,
  Rack,
  RackRow,
  StorageCrate,
} from "@/domain/types";
import { createIdempotencyKey, getCsrfCookie } from "./auth-client";

export type MastersDirectory = {
  departments: Department[];
  locations: Location[];
  racks: Rack[];
  pallets: Pallet[];
};

export type StorageHierarchy = {
  coldRooms: Location[];
  locations: Location[];
  racks: Rack[];
  rows: RackRow[];
  crates: StorageCrate[];
  trays: ProductTray[];
  binders: Binder[];
};

export type BarcodeResolutionEntity = {
  id: string;
  barcode?: string;
  code?: string;
  name?: string;
  binderId?: string;
  trayNumber?: number;
  crateId?: string;
  productName?: string;
  batchNo?: string;
};

export type BarcodeResolution =
  | { found: false }
  | {
      found: true;
      entityType: "PALLET" | "CRATE";
      entity: BarcodeResolutionEntity;
      details?: string;
    }
  | {
      found: true;
      entityType: "RACK";
      entity: BarcodeResolutionEntity;
      details?: string;
    }
  | {
      found: true;
      entityType: "ROW";
      entity: BarcodeResolutionEntity;
      details?: string;
    }
  | {
      found: true;
      entityType: "LOCATION";
      entity: BarcodeResolutionEntity;
      details?: string;
    }
  | {
      found: true;
      entityType: "BINDER";
      entity: BarcodeResolutionEntity;
      details?: string;
    }
  | {
      found: true;
      entityType: "TRAY";
      entity: BarcodeResolutionEntity;
      details?: string;
    };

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
      error: { code: "NETWORK_ERROR", message: "The masters & barcode service could not be reached." },
    };
  }

  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    return {
      ok: false,
      error: { code: "INVALID_RESPONSE", message: "The masters & barcode service returned invalid data." },
    };
  }

  if (!response.ok) {
    const error = (payload as { error?: { code?: string; message?: string } })?.error;
    return {
      ok: false,
      error: {
        code: error?.code || "REQUEST_FAILED",
        message: error?.message || "The masters & barcode request failed.",
      },
    };
  }

  const data = (payload as { data?: T })?.data;
  if (data === undefined) {
    return {
      ok: false,
      error: { code: "INVALID_RESPONSE", message: "The masters & barcode service omitted its response data." },
    };
  }
  return { ok: true, data };
}

function mutation<T>(method: "POST" | "PATCH" | "PUT", path: string, body: unknown): Promise<ApiResponse<T>> {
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
      "Idempotency-Key": createIdempotencyKey(),
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify(body),
  });
}

export const mastersClient = {
  getMasters(): Promise<ApiResponse<MastersDirectory>> {
    return request<MastersDirectory>("/api/masters");
  },

  createMasterEntity(
    type: "departments" | "locations" | "racks" | "pallets",
    payload: Record<string, unknown>,
    reason: string,
  ): Promise<ApiResponse<{ entity: any }>> {
    return mutation("POST", "/api/masters", { type, payload, reason });
  },

  updateMasterEntity(
    type: "departments" | "locations" | "racks" | "pallets",
    id: string,
    updates: Record<string, unknown>,
    reason: string,
  ): Promise<ApiResponse<{ entity: any }>> {
    return mutation("PATCH", `/api/masters/${encodeURIComponent(type)}/${encodeURIComponent(id)}`, { updates, reason });
  },

  activateMasterEntity(
    type: "departments" | "locations" | "racks" | "pallets",
    id: string,
    reason: string,
  ): Promise<ApiResponse<{ entity: any }>> {
    return mutation("POST", `/api/masters/${encodeURIComponent(type)}/${encodeURIComponent(id)}`, {
      action: "ACTIVATE",
      reason,
    });
  },

  deactivateMasterEntity(
    type: "departments" | "locations" | "racks" | "pallets",
    id: string,
    reason: string,
  ): Promise<ApiResponse<{ entity: any }>> {
    return mutation("POST", `/api/masters/${encodeURIComponent(type)}/${encodeURIComponent(id)}`, {
      action: "DEACTIVATE",
      reason,
    });
  },

  getStorageHierarchy(): Promise<ApiResponse<StorageHierarchy>> {
    return request<StorageHierarchy>("/api/storage/hierarchy");
  },

  createStorageRack(
    payload: { code: string; coldRoomId: string; rowCount: number },
    reason: string,
  ): Promise<ApiResponse<{ rack: Rack; rows: RackRow[] }>> {
    return mutation("POST", "/api/storage/racks", { ...payload, reason });
  },

  createStorageCrate(
    payload: { code: string },
    reason: string,
  ): Promise<ApiResponse<{ crate: StorageCrate }>> {
    return mutation("POST", "/api/storage/crates", { ...payload, reason });
  },

  getBarcodeFormats(): Promise<ApiResponse<BarcodeFormat[]>> {
    return request<BarcodeFormat[]>("/api/barcodes/formats");
  },

  updateBarcodeFormats(
    formats: BarcodeFormat[],
    reason: string,
  ): Promise<ApiResponse<{ formats: BarcodeFormat[] }>> {
    return mutation("PUT", "/api/barcodes/formats", { formats, reason });
  },

  generateBarcodes(
    entity: "RACK" | "PALLET" | "BINDER" | "TRAY",
    count: number,
    context?: { locationCode?: string; deptCode?: string },
    reason?: string,
  ): Promise<ApiResponse<{ barcodes: string[]; entity: string }>> {
    return mutation("POST", "/api/barcodes/generate", { entity, count, context, reason });
  },

  resolveBarcode(code: string): Promise<ApiResponse<BarcodeResolution>> {
    return request(`/api/barcodes/resolve?code=${encodeURIComponent(code)}`);
  },

  reprintBarcode(
    id: string,
    entityType: "RACK" | "PALLET" | "BINDER" | "TRAY" | "LOCATION" | "CRATE" | "ROW" | "AREA",
    labelSize: "50x25" | "100x50",
    reason: string,
  ): Promise<ApiResponse<{ reprinted: boolean; entityId: string; labelSize: string }>> {
    return mutation("POST", "/api/barcodes/reprint", { id, entityType, labelSize, reason });
  },
};
