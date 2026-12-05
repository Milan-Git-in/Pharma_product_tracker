import type { AuthUserDto } from "../../lib/auth/user";
import type { Role, User } from "@/domain/types";

type AuthError = { code: string; message: string };

export type AuthResult<T> = {
  ok: boolean;
  data?: T;
  error?: AuthError;
  status: number;
};

export function authDtoToUser(dto: AuthUserDto): User {
  return {
    id: dto.id,
    userId: dto.userId,
    fullName: dto.fullName,
    departmentId: dto.departmentId,
    groupIds: dto.groupIds,
    roles: dto.roles as Role[],
    permissions: dto.permissions,
    eSignMeanings: dto.eSignMeanings,
    status: dto.status,
    failedAttempts: dto.failedAttempts,
    version: dto.version,
    mustChangePassword: dto.mustChangePassword,
    lastLoginAt: dto.lastLoginAt ?? undefined,
    passwordHash: "",
    salt: "",
    passwordHistory: [],
    passwordChangedAt: dto.passwordChangedAt ?? "",
  };
}

export function createIdempotencyKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function getCsrfCookie(): string | null {
  const prefix = "pts_csrf=";
  const cookie = document.cookie.split("; ").find((part) => part.startsWith(prefix));
  return cookie ? decodeURIComponent(cookie.slice(prefix.length)) : null;
}

async function request<T>(
  path: string,
  init: RequestInit,
  mapData: (data: unknown) => T,
): Promise<AuthResult<T>> {
  const response = await fetch(path, { ...init, credentials: "same-origin", cache: "no-store" });
  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    return {
      ok: false,
      status: response.status,
      error: { code: "INVALID_RESPONSE", message: "The authentication service returned an invalid response." },
    };
  }

  if (!response.ok) {
    const error = (payload as { error?: AuthError })?.error;
    return {
      ok: false,
      status: response.status,
      error: error ?? { code: "AUTH_REQUEST_FAILED", message: "Authentication request failed." },
    };
  }

  const body = payload as { data?: unknown };
  return { ok: true, status: response.status, data: mapData(body.data ?? payload) };
}

export const authClient = {
  login(userId: string, password: string) {
    return request(
      "/api/auth/login",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": createIdempotencyKey(),
        },
        body: JSON.stringify({ userId, password }),
      },
      (data) => {
        const result = data as { user: AuthUserDto; expiresAt: string; csrfToken: string };
        return { ...result, user: authDtoToUser(result.user) };
      },
    );
  },

  session() {
    return request(
      "/api/auth/session",
      { method: "GET" },
      (data) => {
        const result = data as { user: AuthUserDto; expiresAt: string; csrfToken: string };
        return { ...result, user: authDtoToUser(result.user) };
      },
    );
  },

  async logout(): Promise<AuthResult<{ loggedOut: boolean }>> {
    const csrfToken = getCsrfCookie();
    if (!csrfToken) {
      return {
        ok: false,
        status: 403,
        error: { code: "CSRF_TOKEN_MISSING", message: "The session CSRF token is unavailable. Refresh and retry sign out." },
      };
    }
    return request(
      "/api/auth/logout",
      {
        method: "POST",
        headers: {
          "Idempotency-Key": createIdempotencyKey(),
          "X-CSRF-Token": csrfToken,
        },
      },
      (data) => data as { loggedOut: boolean },
    );
  },

  async changePassword(currentPassword: string, newPassword: string) {
    const csrfToken = getCsrfCookie();
    if (!csrfToken) {
      return {
        ok: false,
        status: 403,
        error: { code: "CSRF_TOKEN_MISSING", message: "The session CSRF token is unavailable. Refresh and retry." },
      } satisfies AuthResult<unknown>;
    }
    return request(
      "/api/auth/password",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": createIdempotencyKey(),
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      },
      (data) => data as { changed: boolean },
    );
  },
};
