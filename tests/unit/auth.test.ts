import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import {
  csrfIsValid,
  deriveSessionToken,
  getAuthConfig,
  hashRequest,
  hashSessionToken,
  readIdempotencyKey,
} from "../../lib/auth/config";
import { hashPasswordArgon2id, verifyPasswordArgon2id } from "../../lib/auth/password";
import { passwordPolicyError } from "../../lib/auth/password-policy";
import { AuthUserDto, hasAuthPermission } from "../../lib/auth/user";
import { decryptIdempotentSecret, encryptIdempotentSecret } from "../../lib/auth/secret-response";

describe("server authentication primitives", () => {
  it("hashes passwords with Argon2id and rejects mismatched credentials", async () => {
    const encodedHash = await hashPasswordArgon2id("test-password");

    expect(encodedHash.startsWith("$argon2id$")).toBe(true);
    await expect(verifyPasswordArgon2id("test-password", encodedHash)).resolves.toBe(true);
    await expect(verifyPasswordArgon2id("wrong-password", encodedHash)).resolves.toBe(false);
    await expect(verifyPasswordArgon2id("test-password", "legacy-sha256-hash")).resolves.toBe(false);
  });

  it("reconstructs the same opaque session token for an idempotent retry", () => {
    const secret = randomBytes(32);
    const idempotencyKey = randomBytes(32).toString("base64url");
    const sessionId = "session-1";
    const token = deriveSessionToken(secret, idempotencyKey, sessionId);

    expect(deriveSessionToken(secret, idempotencyKey, sessionId)).toBe(token);
    expect(deriveSessionToken(secret, randomBytes(32).toString("base64url"), sessionId)).not.toBe(token);
    expect(hashSessionToken(token)).not.toBe(token);
  });

  it("encrypts temporary credentials before storing idempotent responses", () => {
    const key = randomBytes(32);
    const ciphertext = encryptIdempotentSecret("OneTime#Password9", key);

    expect(ciphertext).not.toHaveProperty("plaintext");
    expect(JSON.stringify(ciphertext)).not.toContain("OneTime#Password9");
    expect(decryptIdempotentSecret(ciphertext, key)).toBe("OneTime#Password9");
    expect(() => decryptIdempotentSecret(ciphertext, randomBytes(32))).toThrow();
  });

  it("requires a 32-byte base64url idempotency key and detects changed login input", () => {
    const key = randomBytes(32).toString("base64url");
    const request = new NextRequest("https://example.test/api/auth/login", {
      headers: { "idempotency-key": key },
    });

    expect(readIdempotencyKey(request)).toBe(key);
    expect(
      readIdempotencyKey(
        new NextRequest("https://example.test/api/auth/login", {
          headers: { "idempotency-key": "too-short" },
        }),
      ),
    ).toBeNull();
    expect(hashRequest(Buffer.alloc(32, 1), "login", "user:password")).not.toBe(
      hashRequest(Buffer.alloc(32, 1), "login", "user:changed"),
    );
  });

  it("enforces the password change policy", () => {
    expect(passwordPolicyError("Strong#Password9")).toBeNull();
    expect(passwordPolicyError("short")).toContain("between 8 and 1024");
    expect(passwordPolicyError("NoNumber#Pass")).toContain("uppercase, lowercase, numeric");
    expect(passwordPolicyError(`A1#${"x".repeat(1022)}`)).toContain("between 8 and 1024");
  });

  it("allows insecure auth cookies only for explicitly enabled loopback development", () => {
    const developmentLoopback = {
      NODE_ENV: "production" as const,
      APP_ORIGIN: "http://localhost:3000",
      ALLOW_INSECURE_AUTH_COOKIE: "1",
      AUTH_SESSION_HMAC_KEY: "11".repeat(32),
    };
    expect(getAuthConfig(developmentLoopback).secureCookies).toBe(false);
    expect(() => getAuthConfig({
      ...developmentLoopback,
      APP_ORIGIN: "http://example.test",
    })).toThrow("APP_ORIGIN must use HTTPS in production.");
    expect(() => getAuthConfig({
      ...developmentLoopback,
      ALLOW_INSECURE_AUTH_COOKIE: "0",
    })).toThrow("APP_ORIGIN must use HTTPS in production.");
  });

  it("checks double-submit CSRF tokens and retains current Admin and HOD permission behavior", () => {
    const admin: AuthUserDto = {
      id: "admin-1",
      userId: "admin1",
      fullName: "Admin",
      departmentId: "dept-1",
      status: "ACTIVE",
      groupIds: ["group-admin"],
      roles: ["ADMIN"],
      permissions: ["workflow.configure"],
      eSignMeanings: [],
      failedAttempts: 0,
      mustChangePassword: false,
      lastLoginAt: null,
      passwordChangedAt: null,
      version: 0,
    };
    const hod: AuthUserDto = {
      ...admin,
      id: "hod-1",
      userId: "hod1",
      groupIds: ["group-hod"],
      roles: ["HOD"],
      permissions: ["binder.view"],
    };

    expect(csrfIsValid("csrf-token", "csrf-token")).toBe(true);
    expect(csrfIsValid("csrf-token", "other-token")).toBe(false);
    expect(hasAuthPermission(admin, "movement.perform")).toBe(true);
    expect(hasAuthPermission(admin, "binder.edit")).toBe(false);
    expect(hasAuthPermission(admin, "workflow.configure")).toBe(true);
    expect(hasAuthPermission(hod, "binder.view", "dept-1")).toBe(true);
    expect(hasAuthPermission(hod, "binder.view", "dept-2")).toBe(false);
  });
});
