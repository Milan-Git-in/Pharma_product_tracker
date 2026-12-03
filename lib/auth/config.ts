import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

export const SESSION_COOKIE = "pts_session";
export const CSRF_COOKIE = "pts_csrf";
export const ABSOLUTE_SESSION_MS = 8 * 60 * 60 * 1000;
export const IDLE_SESSION_MS = 30 * 60 * 1000;
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export type AuthConfig = {
  appOrigin: string;
  secureCookies: boolean;
  hmacKey: Buffer;
};

export function getAuthConfig(environment: NodeJS.ProcessEnv = process.env): AuthConfig {
  const appOrigin = environment.APP_ORIGIN;
  if (!appOrigin) {
    throw new Error("APP_ORIGIN must be set before using authentication routes.");
  }

  const parsedOrigin = new URL(appOrigin);
  if (parsedOrigin.origin !== appOrigin || !["http:", "https:"].includes(parsedOrigin.protocol)) {
    throw new Error("APP_ORIGIN must be an origin without a path or trailing slash.");
  }
  const allowsLoopbackHttp =
    environment.ALLOW_INSECURE_AUTH_COOKIE === "1" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(parsedOrigin.hostname);
  if (
    environment.NODE_ENV === "production" &&
    parsedOrigin.protocol !== "https:" &&
    !allowsLoopbackHttp
  ) {
    throw new Error("APP_ORIGIN must use HTTPS in production.");
  }

  const keyHex = environment.AUTH_SESSION_HMAC_KEY;
  if (!keyHex || !/^[a-fA-F0-9]{64}$/.test(keyHex)) {
    throw new Error("AUTH_SESSION_HMAC_KEY must contain exactly 32 bytes encoded as 64 hex characters.");
  }

  return {
    appOrigin,
    secureCookies: parsedOrigin.protocol === "https:",
    hmacKey: Buffer.from(keyHex, "hex"),
  };
}

export function hasSameOrigin(request: NextRequest, config: AuthConfig): boolean {
  return request.headers.get("origin") === config.appOrigin;
}

export function readIdempotencyKey(request: NextRequest): string | null {
  const key = request.headers.get("idempotency-key");
  if (!key || !/^[A-Za-z0-9_-]{43}$/.test(key)) {
    return null;
  }

  const bytes = Buffer.from(key, "base64url");
  return bytes.length === 32 && bytes.toString("base64url") === key ? key : null;
}

export function hashRequest(hmacKey: Buffer, purpose: string, value: string): string {
  return createHmac("sha256", hmacKey)
    .update(`${purpose}\0${value}`, "utf8")
    .digest("hex");
}

export function deriveSessionToken(hmacKey: Buffer, idempotencyKey: string, sessionId: string): string {
  return createHmac("sha256", hmacKey)
    .update(`pts-session-v1\0${idempotencyKey}\0${sessionId}`, "utf8")
    .digest("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function newCsrfToken(): string {
  return randomBytes(32).toString("base64url");
}

export function csrfIsValid(cookieToken: string | undefined, headerToken: string | null): boolean {
  if (!cookieToken || !headerToken || cookieToken.length !== headerToken.length) {
    return false;
  }
  return timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken));
}

export function setAuthCookies(
  response: NextResponse,
  config: AuthConfig,
  sessionToken: string,
  csrfToken: string,
  expiresAt: Date,
): void {
  const commonOptions = {
    path: "/",
    sameSite: "lax" as const,
    secure: config.secureCookies,
    expires: expiresAt,
  };

  response.cookies.set(SESSION_COOKIE, sessionToken, {
    ...commonOptions,
    httpOnly: true,
  });
  response.cookies.set(CSRF_COOKIE, csrfToken, {
    ...commonOptions,
    httpOnly: false,
  });
}

export function clearAuthCookies(response: NextResponse, config: AuthConfig): void {
  const commonOptions = {
    path: "/",
    sameSite: "lax" as const,
    secure: config.secureCookies,
    expires: new Date(0),
    maxAge: 0,
  };

  response.cookies.set(SESSION_COOKIE, "", { ...commonOptions, httpOnly: true });
  response.cookies.set(CSRF_COOKIE, "", { ...commonOptions, httpOnly: false });
}

export function sessionTouchIsDue(lastSeenAt: Date, now: Date): boolean {
  return lastSeenAt.getTime() <= now.getTime() - SESSION_TOUCH_INTERVAL_MS;
}
