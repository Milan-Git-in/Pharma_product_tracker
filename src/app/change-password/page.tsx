"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import AppLayout from "@/components/layout/AppLayout";
import { authClient } from "@/services/auth-client";
import { systemClient } from "@/services/system-client";
import { useSession } from "@/services/session";
import type { SecurityPolicy } from "@/domain/types";
import { fmtDate } from "@/services/format";

const DEFAULT_POLICY: SecurityPolicy = {
  minLength: 8,
  hardFloor: 6,
  requireUpper: true,
  requireNumber: true,
  requireSpecial: true,
  historyCount: 3,
  expiryDays: 60,
  maxFailedAttempts: 5,
  idleLockMinutes: 30,
  autoLogoffAfterLockMinutes: 5,
};

function estimateEntropy(password: string): { bits: number; poolSize: number } {
  if (!password) return { bits: 0, poolSize: 0 };
  let poolSize = 0;
  if (/[a-z]/.test(password)) poolSize += 26;
  if (/[A-Z]/.test(password)) poolSize += 26;
  if (/[0-9]/.test(password)) poolSize += 10;
  if (/[^a-zA-Z0-9]/.test(password)) poolSize += 33;
  return { bits: password.length * Math.log2(Math.max(poolSize, 1)), poolSize };
}

function strengthRating(bits: number): { label: string; bars: number; tone: "error" | "warn" | "good" | "best" } {
  if (bits <= 0) return { label: "Empty", bars: 0, tone: "error" };
  if (bits < 28) return { label: "Weak", bars: 1, tone: "error" };
  if (bits < 40) return { label: "Fair", bars: 2, tone: "warn" };
  if (bits < 56) return { label: "Strong", bars: 3, tone: "good" };
  return { label: "Excellent", bars: 4, tone: "best" };
}

const BAR_TONES = {
  error: "bg-error",
  warn: "bg-amber-500",
  good: "bg-secondary",
  best: "bg-primary",
} as const;

export default function ChangePasswordPage() {
  const router = useRouter();
  const { currentUser, logout } = useSession();
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [policy, setPolicy] = useState<SecurityPolicy>(DEFAULT_POLICY);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  useEffect(() => {
    let cancelled = false;
    systemClient.getSecurityPolicy().then((res) => {
      if (!cancelled && res.ok && res.data?.policy) setPolicy(res.data.policy);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const entropy = useMemo(() => estimateEntropy(newPassword), [newPassword]);
  const rating = useMemo(() => strengthRating(entropy.bits), [entropy.bits]);

  const passwordChecks = useMemo(() => {
    const checks = [
      {
        id: "len",
        label: `Minimum ${policy.minLength} characters`,
        hint: policy.minLength > 8 ? `(${policy.minLength} required)` : undefined,
        pass: newPassword.length >= policy.minLength,
        required: true,
      },
      {
        id: "upper",
        label: "Uppercase letter",
        hint: policy.requireUpper ? undefined : "(recommended)",
        pass: /[A-Z]/.test(newPassword),
        required: policy.requireUpper,
      },
      {
        id: "num",
        label: "Numeric digit",
        hint: policy.requireNumber ? undefined : "(recommended)",
        pass: /[0-9]/.test(newPassword),
        required: policy.requireNumber,
      },
      {
        id: "special",
        label: "Special symbol",
        hint: policy.requireSpecial ? undefined : "(recommended)",
        pass: /[^a-zA-Z0-9]/.test(newPassword),
        required: policy.requireSpecial,
      },
    ];
    const unmetRequired = checks.filter((check) => check.required && !check.pass);
    return { checks, unmetRequired, allRequiredMet: unmetRequired.length === 0 };
  }, [newPassword, policy]);

  const passwordsMatch =
    confirmPassword.length > 0 && newPassword.length > 0 && confirmPassword === newPassword;

  const expiry = useMemo(() => {
    const changedAtRaw = currentUser?.passwordChangedAt;
    if (!changedAtRaw) return null;
    const changedAt = new Date(changedAtRaw);
    if (Number.isNaN(changedAt.getTime())) return null;
    const expiresAt = new Date(changedAt.getTime() + policy.expiryDays * 86_400_000);
    const daysLeft = Math.ceil((expiresAt.getTime() - Date.now()) / 86_400_000);
    return { expiresAt, daysLeft };
  }, [currentUser?.passwordChangedAt, policy.expiryDays]);

  const mustChange = Boolean(currentUser?.mustChangePassword) || (expiry !== null && expiry.daysLeft <= 0);

  const handlePasswordChange = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    if (newPassword !== confirmPassword) {
      setError("New password and confirmation do not match.");
      return;
    }
    if (newPassword.length < policy.hardFloor) {
      setError(`Password must be at least ${policy.hardFloor} characters.`);
      return;
    }

    setSubmitting(true);
    try {
      const result = await authClient.changePassword(currentPassword, newPassword);
      if (!result.ok) {
        setError(result.error?.message || "Password change failed.");
        return;
      }
      window.location.replace("/login?passwordChanged=1");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Password service is unavailable.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    try {
      await logout();
      router.replace("/login");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not safely end the session.");
    }
  };

  const passwordInputClass =
    "w-full h-11 pl-3.5 pr-11 bg-surface-container-low rounded-lg text-on-surface font-mono font-label-md text-label-md focus:bg-surface-container-lowest focus:outline-none focus:ring-2 focus:ring-primary transition-all";
  const toggleClass =
    "absolute right-0 top-0 bottom-0 px-3.5 flex items-center justify-center text-on-surface-variant hover:text-on-surface min-h-[44px] min-w-[44px]";

  return (
    <AppLayout>
      <div className="flex flex-col w-full pb-margin-lg">
        {/*  Top Breadcrumb & Metadata Track  */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-space-sm py-space-md mb-space-sm">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2 text-on-surface-variant">
              <span className="font-caption text-caption uppercase tracking-wider">System Administration</span>
              <span className="text-outline-variant font-label-sm text-caption">/</span>
              <span className="font-caption text-caption uppercase tracking-wider">Security &amp; Credentials</span>
              <span className="text-outline-variant font-label-sm text-caption">/</span>
              <span className="font-caption text-caption uppercase tracking-wider text-secondary font-semibold">Change Password</span>
            </div>
            <div className="flex flex-wrap items-center gap-space-sm mt-1">
              <h1 className="font-headline-lg text-headline-lg font-semibold text-primary tracking-tight">Change Password</h1>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-secondary-container/60 text-on-secondary-container font-label-sm text-label-sm font-mono font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-secondary"></span>
                Policy: {policy.expiryDays}-Day Expiry
              </span>
            </div>
            <p className="font-body-md text-body-md text-on-surface-variant max-w-3xl">
              Update secure analytical credentials required for FDA 21 CFR Part 11 compliant electronic signatures and sterile line release validation.
            </p>
          </div>
          {/*  Active Audit Context Badge  */}
          <div className="flex items-center gap-3 p-3 rounded-lg bg-surface-container-low self-start md:self-auto">
            <div className="w-9 h-9 rounded bg-surface-container-lowest flex items-center justify-center text-secondary shadow-sm">
              <span className="material-symbols-outlined text-[20px]">fingerprint</span>
            </div>
            <div className="flex flex-col">
              <span className="font-caption text-[10px] text-on-surface-variant uppercase tracking-wider">Target Identity</span>
              <span className="font-label-md text-label-md text-on-surface font-semibold font-mono">{currentUser ? `${currentUser.userId} • ${currentUser.fullName}` : "No active user"}</span>
            </div>
          </div>
        </div>
        {/*  Main Content Grid: Workspace + Side Guidance Panel  */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
          {/*  Primary Form Column (8 Cols)  */}
          <div className="lg:col-span-8 flex flex-col gap-space-md">
            {/*  Expiry Callout — real status from passwordChangedAt + policy  */}
            <div className={`p-space-md rounded-lg flex items-start gap-space-md ${mustChange ? "bg-error-container/40" : "bg-surface-container-low"}`}>
              <div className={`w-8 h-8 rounded flex items-center justify-center shrink-0 mt-0.5 ${mustChange ? "bg-error-container text-on-error-container" : "bg-secondary-container text-on-secondary-container"}`}>
                <span className="material-symbols-outlined text-[20px]">schedule</span>
              </div>
              <div className="flex flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-headline-sm text-headline-sm text-on-surface font-semibold">Credential Expiry Cycle</span>
                  {mustChange ? (
                    <span className="px-2 py-0.5 rounded bg-error-container text-on-error-container font-label-sm text-[11px] font-mono font-semibold">STATUS: EXPIRY REQUIRED</span>
                  ) : expiry ? (
                    <span className="px-2 py-0.5 rounded bg-secondary-container text-on-secondary-container font-label-sm text-[11px] font-mono font-semibold">
                      {expiry.daysLeft <= 1 ? "STATUS: EXPIRING" : "STATUS: ACTIVE"}
                    </span>
                  ) : null}
                </div>
                <p className="font-body-sm text-body-sm text-on-surface-variant leading-relaxed">
                  {mustChange ? (
                    <>This account requires a password change{expiry ? <> — the current credential reached its {policy.expiryDays}-day cycle on <span className="font-label-sm text-on-surface font-mono">{fmtDate(expiry.expiresAt)}</span></> : " before first use"}.</>
                  ) : expiry ? (
                    <>The current password expires on <span className="font-label-sm text-on-surface font-mono">{fmtDate(expiry.expiresAt)}</span> ({expiry.daysLeft} day{expiry.daysLeft === 1 ? "" : "s"} remaining) under the {policy.expiryDays}-day rotation policy.</>
                  ) : (
                    <>Passwords rotate every {policy.expiryDays} days under the current security policy.</>
                  )}
                </p>
              </div>
            </div>
            {/*  Credential Form Container  */}
            <div className="rounded-lg bg-surface-container-lowest p-space-lg shadow-sm">
              <form className="flex flex-col gap-space-md" id="password-form" onSubmit={handlePasswordChange}>
                {error && <div role="alert" className="rounded-lg bg-error-container px-3 py-2 text-sm text-on-error-container">{error}</div>}
                {/*  Current Password  */}
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <label className="font-label-md text-label-md text-on-surface font-semibold flex items-center gap-1.5" htmlFor="curr-pwd">
                      Current Password <span className="text-error">*</span>
                    </label>
                    <span className="font-caption text-caption text-on-surface-variant">Required to authorize the change</span>
                  </div>
                  <div className="relative flex items-center">
                    <input autoComplete="current-password" className={passwordInputClass} id="curr-pwd" name="currentPassword" onChange={(event) => setCurrentPassword(event.target.value)} placeholder="Enter current password" required type={showCurrent ? "text" : "password"} value={currentPassword}/>
                    <button aria-label="Toggle Current Password Visibility" className={toggleClass} onClick={() => setShowCurrent((value) => !value)} type="button">
                      <span className="material-symbols-outlined text-[20px]">{showCurrent ? "visibility_off" : "visibility"}</span>
                    </button>
                  </div>
                </div>
                <div className="h-px bg-surface-container-high my-1"></div>
                {/*  New Password  */}
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <label className="font-label-md text-label-md text-on-surface font-semibold flex items-center gap-1.5" htmlFor="new-pwd">
                      New Compliance Password <span className="text-error">*</span>
                    </label>
                    <span className="font-caption text-caption text-on-surface-variant">Policy-enforced</span>
                  </div>
                  <div className="relative flex items-center">
                    <input autoComplete="new-password" className={passwordInputClass} id="new-pwd" name="newPassword" onChange={(event) => setNewPassword(event.target.value)} placeholder="Enter robust new passphrase" required type={showNew ? "text" : "password"} value={newPassword}/>
                    <button aria-label="Toggle New Password Visibility" className={toggleClass} onClick={() => setShowNew((value) => !value)} type="button">
                      <span className="material-symbols-outlined text-[20px]">{showNew ? "visibility_off" : "visibility"}</span>
                    </button>
                  </div>
                  {/*  Live Entropy Meter  */}
                  <div className="mt-2.5 p-3 rounded-lg bg-surface-container-low flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="font-caption text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">Entropy Analysis</span>
                      <span className={`font-label-sm text-label-sm font-semibold font-mono ${
                        rating.tone === "error" ? "text-error" : rating.tone === "warn" ? "text-amber-600" : rating.tone === "best" ? "text-primary" : "text-secondary"
                      }`}>
                        {newPassword ? `${rating.label} (~${Math.round(entropy.bits)} bits)` : "—"}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5 h-1.5 w-full">
                      {[0, 1, 2, 3].map((index) => (
                        <div
                          key={index}
                          className={`h-full rounded-full transition-colors duration-300 ${index < rating.bars ? BAR_TONES[rating.tone] : "bg-surface-container-high"}`}
                        />
                      ))}
                    </div>
                    <p className="font-caption text-[10px] text-on-surface-variant">
                      Estimated from length and character classes in use — the server enforces the authoritative policy on submit.
                    </p>
                  </div>
                </div>
                {/*  Live Validation Checklist  */}
                <div className="rounded-lg bg-surface-container-low/80 p-3.5 flex flex-col gap-2">
                  <span className="font-caption text-[10px] uppercase font-bold text-on-surface-variant tracking-wider">Password Policy Checklist</span>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                    {passwordChecks.checks.map((check) => (
                      <div key={check.id} className={`flex items-center gap-2 ${check.pass ? "text-on-surface" : "text-on-surface-variant"}`}>
                        <span className={`material-symbols-outlined text-[18px] ${check.pass ? "text-secondary" : "text-outline"}`}>
                          {check.pass ? "check_circle" : "radio_button_unchecked"}
                        </span>
                        <span className="font-body-sm text-body-sm">
                          {check.label}
                          {check.hint && <span className="font-label-sm text-[11px] text-on-surface-variant font-mono"> {check.hint}</span>}
                        </span>
                      </div>
                    ))}
                    <div className="md:col-span-2 flex items-center gap-2 text-on-surface-variant">
                      <span className="material-symbols-outlined text-[18px] text-outline">history</span>
                      <span className="font-body-sm text-body-sm">
                        Password history: must differ from your last {policy.historyCount} password{policy.historyCount === 1 ? "" : "s"} <span className="font-label-sm text-[11px] text-on-surface-variant font-mono">(verified on submit)</span>
                      </span>
                    </div>
                  </div>
                </div>
                {/*  Confirm New Password  */}
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <label className="font-label-md text-label-md text-on-surface font-semibold flex items-center gap-1.5" htmlFor="confirm-pwd">
                      Confirm New Password <span className="text-error">*</span>
                    </label>
                    {confirmPassword.length > 0 && (
                      <span className={`inline-flex items-center gap-1 font-label-sm text-label-sm font-mono ${passwordsMatch ? "text-secondary" : "text-error"}`}>
                        <span className="material-symbols-outlined text-[14px]">{passwordsMatch ? "done_all" : "error"}</span>
                        {passwordsMatch ? "Passwords match" : "Passwords do not match"}
                      </span>
                    )}
                  </div>
                  <div className="relative flex items-center">
                    <input autoComplete="new-password" className={passwordInputClass} id="confirm-pwd" name="confirmPassword" onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Re-enter new compliance password" required type={showConfirm ? "text" : "password"} value={confirmPassword}/>
                    <button aria-label="Toggle Confirm Password Visibility" className={toggleClass} onClick={() => setShowConfirm((value) => !value)} type="button">
                      <span className="material-symbols-outlined text-[20px]">{showConfirm ? "visibility_off" : "visibility"}</span>
                    </button>
                  </div>
                </div>
                {/*  Electronic Signatures Declaration Box  */}
                <div className="p-3.5 rounded-lg bg-surface-container flex items-start gap-3 mt-1">
                  <span className="material-symbols-outlined text-secondary text-[22px] shrink-0 mt-0.5">verified_user</span>
                  <div className="flex flex-col text-on-surface-variant font-body-sm text-body-sm">
                    <span className="font-semibold text-on-surface">21 CFR §11.200 Legal Declaration</span>
                    Submitting this change binds your user identity (<span className="font-mono text-on-surface">{currentUser?.userId || "—"}</span>) to all subsequent batch entries, reconciliation approvals, and deviation logs executed under these credentials.
                  </div>
                </div>
                {/*  Operational Hit-Target Actions  */}
                <div className="flex flex-col sm:flex-row items-center justify-between gap-space-sm pt-space-sm">
                  <button className="w-full sm:w-auto px-5 min-h-[44px] rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface font-label-lg text-label-lg font-semibold flex items-center justify-center gap-2 transition-colors" onClick={handleCancel} type="button">
                    <span className="material-symbols-outlined text-[18px]">logout</span>
                    Cancel / Return
                  </button>
                  <button className="w-full sm:w-auto px-6 min-h-[44px] rounded-lg bg-primary-container hover:bg-primary text-on-primary font-label-lg text-label-lg font-semibold shadow-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50" disabled={submitting || !passwordChecks.allRequiredMet || !passwordsMatch || !currentPassword} type="submit">
                    <span className="material-symbols-outlined text-[18px]">lock_reset</span>
                    {submitting ? "Updating..." : "Update Password & Continue to PTS"}
                  </button>
                </div>
              </form>
            </div>
          </div>
          {/*  Side Regulatory Reference & Diagnostic Panel (4 Cols)  */}
          <div className="lg:col-span-4 flex flex-col gap-space-md">
            {/*  Account Credentials Matrix — live user + policy  */}
            <div className="rounded-lg bg-surface-container-lowest p-space-md shadow-sm flex flex-col gap-space-sm">
              <div className="flex items-center justify-between">
                <span className="font-caption text-[10px] uppercase font-bold text-on-surface-variant tracking-wider">Account Credentials</span>
                <span className="px-2 py-0.5 rounded bg-surface-container text-on-surface font-label-sm text-[11px] font-mono">LIVE</span>
              </div>
              <div className="flex items-center gap-3 py-1">
                <div className="w-12 h-12 rounded-lg bg-secondary-container/40 text-secondary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[28px]">shield_person</span>
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="font-headline-sm text-headline-sm text-on-surface truncate">{currentUser?.fullName || "—"}</span>
                  <span className="font-body-sm text-body-sm text-on-surface-variant font-mono truncate">
                    {currentUser ? `Role: ${(currentUser.roles ?? []).join(" + ") || "User"}` : "No active user"}
                  </span>
                </div>
              </div>
              <div className="p-3 rounded-lg bg-surface-container-low flex flex-col gap-2">
                <div className="flex items-center justify-between text-body-sm font-body-sm">
                  <span className="text-on-surface-variant">User ID:</span>
                  <span className="font-semibold text-on-surface font-mono">{currentUser?.userId || "—"}</span>
                </div>
                <div className="flex items-center justify-between text-body-sm font-body-sm">
                  <span className="text-on-surface-variant">Min length:</span>
                  <span className="font-semibold text-on-surface font-mono">{policy.minLength} chars</span>
                </div>
                <div className="flex items-center justify-between text-body-sm font-body-sm">
                  <span className="text-on-surface-variant">Lockout threshold:</span>
                  <span className="font-semibold text-error font-mono">{policy.maxFailedAttempts} Failed Attempts</span>
                </div>
                <div className="flex items-center justify-between text-body-sm font-body-sm">
                  <span className="text-on-surface-variant">Rotation:</span>
                  <span className="font-semibold text-secondary font-mono">Every {policy.expiryDays} days</span>
                </div>
              </div>
            </div>
            {/*  Regulatory Mandate Card  */}
            <div className="rounded-lg bg-surface-container-lowest p-space-md shadow-sm flex flex-col gap-space-sm">
              <div className="flex items-center gap-2 text-primary">
                <span className="material-symbols-outlined text-[20px]">gavel</span>
                <h3 className="font-headline-sm text-headline-sm font-semibold">GMP Regulatory Security Standards</h3>
              </div>
              <p className="font-body-sm text-body-sm text-on-surface-variant leading-relaxed">
                Biopharmaceutical systems adhere strictly to predicate rules governing electronic identity accountability:
              </p>
              <div className="space-y-3 pt-1">
                <div className="flex items-start gap-2.5">
                  <div className="w-5 h-5 rounded bg-surface-container text-secondary flex items-center justify-center shrink-0 mt-0.5">
                    <span className="font-label-sm text-[10px] font-mono font-bold">11A</span>
                  </div>
                  <div className="flex flex-col">
                    <span className="font-label-md text-label-md font-semibold text-on-surface">21 CFR §11.200 Controls</span>
                    <span className="font-body-sm text-[12px] text-on-surface-variant">Requires unique passwords per individual. Re-use of expired passwords across differing active operators is permanently blocked.</span>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <div className="w-5 h-5 rounded bg-surface-container text-secondary flex items-center justify-center shrink-0 mt-0.5">
                    <span className="font-label-sm text-[10px] font-mono font-bold">11B</span>
                  </div>
                  <div className="flex flex-col">
                    <span className="font-label-md text-label-md font-semibold text-on-surface">Dual-Factor for Lot Clearance</span>
                    <span className="font-body-sm text-[12px] text-on-surface-variant">Electronic sign-off requires initial full alphanumeric authentication followed by per-step PIN token verification.</span>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <div className="w-5 h-5 rounded bg-surface-container text-secondary flex items-center justify-center shrink-0 mt-0.5">
                    <span className="font-label-sm text-[10px] font-mono font-bold">11C</span>
                  </div>
                  <div className="flex flex-col">
                    <span className="font-label-md text-label-md font-semibold text-on-surface">Audit Trail Logging</span>
                    <span className="font-body-sm text-[12px] text-on-surface-variant">All modifications, attempts, and successful updates are committed with cryptographic time-stamps to immutable audit store.</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
