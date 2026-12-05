import type { ApiResponse } from "@/domain/types";
import { createIdempotencyKey, getCsrfCookie } from "./auth-client";

/** Shared fetch wrapper for the JSON API envelope used by all *-client services. */
export async function apiRequest<T>(
  path: string,
  init?: RequestInit,
  fallbackCode = "REQUEST_FAILED",
): Promise<ApiResponse<T>> {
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
      error: { code: "NETWORK_ERROR", message: "The service could not be reached." },
    };
  }

  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    return {
      ok: false,
      error: { code: "INVALID_RESPONSE", message: "The service returned invalid data." },
    };
  }

  if (!response.ok) {
    const error = (payload as { error?: { code?: string; message?: string } })?.error;
    return {
      ok: false,
      error: {
        code: error?.code || fallbackCode,
        message: error?.message || "The request failed.",
      },
    };
  }

  const data = (payload as { data?: T })?.data;
  if (data === undefined) {
    return {
      ok: false,
      error: { code: "INVALID_RESPONSE", message: "The service omitted its response data." },
    };
  }
  return { ok: true, data };
}

export function apiMutation<T>(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body: unknown,
  fallbackCode = "MUTATION_FAILED",
): Promise<ApiResponse<T>> {
  const csrfToken = getCsrfCookie();
  if (!csrfToken) {
    return Promise.resolve({
      ok: false,
      error: { code: "CSRF_TOKEN_MISSING", message: "The session CSRF token is unavailable. Refresh and retry." },
    } satisfies ApiResponse<never>);
  }
  return apiRequest<T>(
    path,
    {
      method,
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": createIdempotencyKey(),
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(body),
    },
    fallbackCode,
  );
}
