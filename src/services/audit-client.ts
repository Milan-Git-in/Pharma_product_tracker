import type { ApiResponse, AuditEntry } from "@/domain/types";

export type AuditFilterParams = {
  from?: string;
  to?: string;
  user?: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  product?: string;
  lot?: string;
  batch?: string;
  role?: string;
  sort?: "asc" | "desc";
};

export type AuditVerifyResult = {
  valid: boolean;
  totalEntries: number;
  tamperedSeq?: number;
  error?: string;
};

async function request<T>(path: string): Promise<ApiResponse<T>> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    return {
      ok: false,
      error: { code: "NETWORK_ERROR", message: "The audit service could not be reached." },
    };
  }

  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    return {
      ok: false,
      error: { code: "INVALID_RESPONSE", message: "The audit service returned invalid data." },
    };
  }

  const data = (payload as { data?: T })?.data;
  if (!response.ok) {
    const error = (payload as { error?: { code?: string; message?: string } })?.error;
    // Note: verifyAuditChain returns status 409 with data when chain is invalid
    if (data !== undefined) {
      return { ok: true, data };
    }
    return {
      ok: false,
      error: {
        code: error?.code || "AUDIT_REQUEST_FAILED",
        message: error?.message || "The audit request failed.",
      },
    };
  }

  if (data === undefined) {
    return {
      ok: false,
      error: { code: "INVALID_RESPONSE", message: "The audit service omitted its response data." },
    };
  }
  return { ok: true, data };
}

export const auditClient = {
  getAuditLog(filters?: AuditFilterParams): Promise<ApiResponse<AuditEntry[]>> {
    const query = new URLSearchParams();
    if (filters) {
      for (const [key, val] of Object.entries(filters)) {
        if (val) query.set(key, val);
      }
    }
    const qs = query.toString();
    return request<AuditEntry[]>(`/api/admin/audit${qs ? `?${qs}` : ""}`);
  },

  getAuditRecord(entityId: string, entityType?: string): Promise<ApiResponse<AuditEntry[]>> {
    const params = new URLSearchParams({ entityId });
    if (entityType) params.set("entityType", entityType);
    return request<AuditEntry[]>(`/api/admin/audit?${params.toString()}`);
  },

  verifyAuditChain(): Promise<ApiResponse<AuditVerifyResult>> {
    return request<AuditVerifyResult>("/api/admin/audit/verify");
  },
};
