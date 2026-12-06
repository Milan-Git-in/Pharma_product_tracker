import { setTerms, type TermsDictionary } from "@/config/terms";
import type { ApiResponse, HoldRule, SignRoute, WorkflowStage } from "@/domain/types";
import { createIdempotencyKey, getCsrfCookie } from "./auth-client";

export type CompanyProfile = {
  companyName: string;
  divisionName: string;
  facilityCode: string;
  address: string;
};

export type GeneralConfig = {
  terms: TermsDictionary;
  company: CompanyProfile;
  storageDetail: string;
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
      error: { code: "NETWORK_ERROR", message: "The configuration service could not be reached." },
    };
  }

  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    return {
      ok: false,
      error: { code: "INVALID_RESPONSE", message: "The configuration service returned invalid data." },
    };
  }

  if (!response.ok) {
    const error = (payload as { error?: { code?: string; message?: string } })?.error;
    return {
      ok: false,
      error: {
        code: error?.code || "CONFIG_REQUEST_FAILED",
        message: error?.message || "The configuration request failed.",
      },
    };
  }

  const data = (payload as { data?: T })?.data;
  if (data === undefined) {
    return {
      ok: false,
      error: { code: "INVALID_RESPONSE", message: "The configuration service omitted its response data." },
    };
  }
  return { ok: true, data };
}

function mutation<T>(method: "POST" | "PUT", path: string, body: unknown): Promise<ApiResponse<T>> {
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

export const configClient = {
  getWorkflowStages(): Promise<ApiResponse<{ stages: WorkflowStage[]; version: number; occupancy?: Record<string, number> }>> {
    return request<{ stages: WorkflowStage[]; version: number; occupancy?: Record<string, number> }>("/api/config/workflow");
  },

  updateWorkflowStages(
    stages: WorkflowStage[],
    reason: string,
  ): Promise<ApiResponse<{ stages: WorkflowStage[]; version: number }>> {
    return mutation("PUT", "/api/config/workflow", { stages, reason });
  },

  getHoldRules(): Promise<ApiResponse<HoldRule[]>> {
    return request<HoldRule[]>("/api/config/hold-rules");
  },

  updateHoldRules(
    rules: HoldRule[],
    reason: string,
  ): Promise<ApiResponse<{ rules: HoldRule[]; version: number }>> {
    return mutation("PUT", "/api/config/hold-rules", { rules, reason });
  },

  getSignRoute(): Promise<ApiResponse<SignRoute>> {
    return request<SignRoute>("/api/config/sign-route");
  },

  updateSignRoute(
    route: SignRoute,
    reason: string,
  ): Promise<ApiResponse<{ route: SignRoute; version: number }>> {
    return mutation("PUT", "/api/config/sign-route", { route, reason });
  },

  async getGeneralConfig(): Promise<ApiResponse<GeneralConfig>> {
    const res = await request<GeneralConfig>("/api/config/general");
    if (res.ok && res.data?.terms) {
      setTerms(res.data.terms);
    }
    return res;
  },

  async updateGeneralConfig(
    payload: GeneralConfig,
    reason: string,
  ): Promise<ApiResponse<GeneralConfig>> {
    const res = await mutation<GeneralConfig>("PUT", "/api/config/general", {
      ...payload,
      reason,
    });
    if (res.ok && res.data?.terms) {
      setTerms(res.data.terms);
    }
    return res;
  },

  exportFullConfig(): Promise<ApiResponse<unknown>> {
    return request<unknown>("/api/config/export");
  },

  importFullConfig(
    importData: unknown,
    reason: string,
  ): Promise<ApiResponse<{ imported: boolean; timestamp: string }>> {
    return mutation("POST", "/api/config/import", { importData, reason });
  },
};
