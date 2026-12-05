"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AppLayout from "@/components/layout/AppLayout";
import { useSession } from "@/services/session";
import { authClient } from "@/services/auth-client";
import { systemClient } from "@/services/system-client";
import type { SecurityPolicy } from "@/domain/types";

const FALLBACK_POLICY: SecurityPolicy = {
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

export default function SessionLockPage() {
  const router = useRouter();
  const { currentUser, logout } = useSession();
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [policy, setPolicy] = useState<SecurityPolicy>(FALLBACK_POLICY);
  const [secondsLeft, setSecondsLeft] = useState(
    FALLBACK_POLICY.autoLogoffAfterLockMinutes * 60,
  );

  useEffect(() => {
    let cancelled = false;
    systemClient.getSecurityPolicy().then((res) => {
      if (!cancelled && res.ok && res.data?.policy) {
        setPolicy(res.data.policy);
        setSecondsLeft(res.data.policy.autoLogoffAfterLockMinutes * 60);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (secondsLeft <= 0) {
      void handleLogout();
      return;
    }
    const timer = setInterval(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secondsLeft]);

  const handleLogout = async () => {
    try {
      await logout();
    } finally {
      router.replace("/login");
    }
  };

  const handleUnlock = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!currentUser || submitting) return;
    setSubmitting(true);
    setError("");
    const result = await authClient.login(currentUser.userId, password);
    setSubmitting(false);
    if (result.ok) {
      router.replace("/");
    } else {
      setError(result.error?.message || "Authentication failed. Verify your password and retry.");
      setPassword("");
    }
  };

  const initials = (currentUser?.fullName ?? "?")
    .split(/\s+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const countdown = `${String(Math.floor(secondsLeft / 60)).padStart(2, "0")}:${String(secondsLeft % 60).padStart(2, "0")}`;

  return (
    <AppLayout screenCode="S03">
      <div className="flex flex-col w-full relative">
{/*  In-flight Dashboard Content (Simulated Live Biopharma Terminal in Background)  */}
<div aria-hidden="true" className="w-full space-y-space-md opacity-45 pointer-events-none select-none transition-all duration-300 filter blur-[1.5px]">
{/*  Top KPI & Operational Context Bar  */}
<div className="grid grid-cols-1 md:grid-cols-4 gap-gutter">
<div className="bg-surface-container-lowest p-space-md rounded-lg shadow-sm flex items-center justify-between">
<div>
<span className="font-caption text-caption text-on-surface-variant uppercase tracking-wider block">Target Line</span>
<span className="font-headline-sm text-headline-sm text-primary font-semibold">Packaging Line 02</span>
<span className="font-label-sm text-label-sm text-secondary block mt-0.5">Continuous Monitoring Active</span>
</div>
<div className="w-10 h-10 rounded-full bg-secondary-container flex items-center justify-center text-on-secondary-container">
<span className="material-symbols-outlined text-[22px]">precision_manufacturing</span>
</div>
</div>
<div className="bg-surface-container-lowest p-space-md rounded-lg shadow-sm flex items-center justify-between">
<div>
<span className="font-caption text-caption text-on-surface-variant uppercase tracking-wider block">Active Batch</span>
<span className="font-label-lg text-label-lg font-mono text-on-surface font-semibold">B260117</span>
<span className="font-body-sm text-body-sm text-on-surface-variant block truncate max-w-[150px]">Insulin Glargine 100 IU</span>
</div>
<div className="w-10 h-10 rounded-full bg-surface-container-high flex items-center justify-center text-primary">
<span className="material-symbols-outlined text-[22px]">medication</span>
</div>
</div>
<div className="bg-surface-container-lowest p-space-md rounded-lg shadow-sm flex items-center justify-between">
<div>
<span className="font-caption text-caption text-on-surface-variant uppercase tracking-wider block">Cumulative Hold Alert</span>
<span className="font-label-lg text-label-lg font-mono text-error font-semibold">0h 48m / 1h 00m</span>
<span className="font-caption text-caption text-error font-medium block">Stage Hold Limit: 80%</span>
</div>
<div className="w-10 h-10 rounded-full bg-error-container/60 flex items-center justify-center text-error">
<span className="material-symbols-outlined text-[22px]">timer</span>
</div>
</div>
<div className="bg-surface-container-lowest p-space-md rounded-lg shadow-sm flex items-center justify-between">
<div>
<span className="font-caption text-caption text-on-surface-variant uppercase tracking-wider block">Terminal Node</span>
<span className="font-label-lg text-label-lg font-mono text-on-surface">WS-PACK-04</span>
<span className="font-label-sm text-label-sm text-on-surface-variant">Cleanroom Class D</span>
</div>
<div className="w-10 h-10 rounded-full bg-surface-container-high flex items-center justify-center text-on-surface-variant">
<span className="material-symbols-outlined text-[22px]">desktop_windows</span>
</div>
</div>
</div>
{/*  Active Line 2 Batches Data Table  */}
<div className="bg-surface-container-lowest rounded-lg shadow-sm overflow-hidden">
<div className="p-space-md bg-surface-container-low flex items-center justify-between">
<div className="flex items-center gap-space-sm">
<span className="material-symbols-outlined text-primary text-[20px]">view_timeline</span>
<span className="font-headline-sm text-headline-sm text-on-surface font-semibold">Packing Line 2 • Active Lot Tracking Matrix</span>
<span className="font-label-sm text-label-sm px-2 py-0.5 rounded bg-surface-variant text-on-surface-variant font-mono">SOP-PKG-0822-v4</span>
</div>
<div className="flex items-center gap-2">
<span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-surface-container text-on-surface-variant font-label-sm text-label-sm font-mono">
<span className="w-1.5 h-1.5 rounded-full bg-secondary"></span>
            Sync: Nominal
          </span>
</div>
</div>
<div className="overflow-x-auto">
<table className="w-full text-left">
<thead>
<tr className="bg-surface-container-low/50 text-on-surface-variant font-caption text-caption uppercase tracking-wider">
<th className="py-3 px-4">Lot ID</th>
<th className="py-3 px-4">Batch Number</th>
<th className="py-3 px-4">Product Name / Strength</th>
<th className="py-3 px-4">Current Stage &amp; Station</th>
<th className="py-3 px-4">Hold Clock &amp; Status</th>
<th className="py-3 px-4">Pallet &amp; Cold Room</th>
</tr>
</thead>
<tbody className="divide-y divide-surface-container font-body-sm text-body-sm">
{/*  Row 1: Attention/Amber  */}
<tr className="bg-surface-container-lowest">
<td className="py-3.5 px-4 font-label-md text-label-md font-mono font-semibold text-primary">LT-26A017</td>
<td className="py-3.5 px-4 font-label-md text-label-md font-mono text-on-surface">B260117</td>
<td className="py-3.5 px-4 font-medium text-on-surface">
                Insulin Glargine 100 IU/mL
                <span className="block font-caption text-caption text-on-surface-variant">3 mL Cartridge • Pack Type A</span>
</td>
<td className="py-3.5 px-4">
<div className="flex items-center gap-1.5">
<span className="w-2 h-2 rounded-full bg-secondary animate-pulse"></span>
<span className="font-semibold text-on-surface">Visual Inspection</span>
</div>
<span className="font-caption text-caption text-on-surface-variant block">Automated Camera 02</span>
</td>
<td className="py-3.5 px-4">
<span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-surface-container-highest text-on-surface-variant font-label-sm text-label-sm font-mono font-semibold">
<span className="w-2 h-2 rounded-full bg-error"></span>
                  0h 48m (Max 1h)
                </span>
</td>
<td className="py-3.5 px-4 font-label-sm text-label-sm font-mono text-on-surface-variant">
                PL-26-000124 • CR-02
              </td>
</tr>
{/*  Row 2: Nominal  */}
<tr className="bg-surface-container-lowest">
<td className="py-3.5 px-4 font-label-md text-label-md font-mono font-semibold text-primary">LT-26A018</td>
<td className="py-3.5 px-4 font-label-md text-label-md font-mono text-on-surface">B260118</td>
<td className="py-3.5 px-4 font-medium text-on-surface">
                Adalimumab 40 mg/0.8 mL
                <span className="block font-caption text-caption text-on-surface-variant">Prefilled Syringe • Carton Tier 1</span>
</td>
<td className="py-3.5 px-4">
<div className="flex items-center gap-1.5">
<span className="w-2 h-2 rounded-full bg-secondary"></span>
<span>Cold Room Staging</span>
</div>
<span className="font-caption text-caption text-on-surface-variant block">Rack RK-CR01-001</span>
</td>
<td className="py-3.5 px-4">
<span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-secondary-container text-on-secondary-container font-label-sm text-label-sm font-mono font-semibold">
<span className="w-2 h-2 rounded-full bg-primary"></span>
                  0h 22m (OK)
                </span>
</td>
<td className="py-3.5 px-4 font-label-sm text-label-sm font-mono text-on-surface-variant">
                PL-26-000125 • CR-01
              </td>
</tr>
</tbody>
</table>
</div>
</div>
{/*  Secondary Line Health Graph Area  */}
<div className="grid grid-cols-1 lg:grid-cols-3 gap-gutter">
<div className="bg-surface-container-lowest p-space-md rounded-lg shadow-sm col-span-2">
<div className="flex items-center justify-between mb-3">
<span className="font-headline-sm text-headline-sm text-on-surface font-semibold">Cold Chain Temperature Integrity (CR-01 / CR-02)</span>
<span className="font-label-sm text-label-sm text-on-surface-variant font-mono">Range: +2.0°C to +8.0°C</span>
</div>
<div className="h-32 w-full bg-surface-container-low rounded flex items-center justify-center p-4">
<svg className="w-full h-full text-secondary" fill="none" preserveAspectRatio="none" viewBox="0 0 600 100">
<path d="M0 60 Q 50 55, 100 62 T 200 58 T 300 65 T 400 60 T 500 62 T 600 59" fill="none" stroke="currentColor" strokeWidth="2.5"></path>
<path d="M0 60 Q 50 55, 100 62 T 200 58 T 300 65 T 400 60 T 500 62 T 600 59 L 600 100 L 0 100 Z" fill="currentColor" fill-opacity="0.08"></path>
</svg>
</div>
</div>
<div className="bg-surface-container-lowest p-space-md rounded-lg shadow-sm flex flex-col justify-between">
<div>
<span className="font-headline-sm text-headline-sm text-on-surface font-semibold block mb-1">Station Equipment Check</span>
<span className="font-caption text-caption text-on-surface-variant">All thermal sensors calibrated through Q3-2025</span>
</div>
<div className="space-y-2 mt-4">
<div className="p-2 rounded bg-surface-container-low flex items-center justify-between">
<span className="font-body-sm text-body-sm text-on-surface">Vision Cam 02</span>
<span className="font-label-sm text-label-sm text-secondary font-mono">Online • 99.8%</span>
</div>
<div className="p-2 rounded bg-surface-container-low flex items-center justify-between">
<span className="font-body-sm text-body-sm text-on-surface">Cartoner Seal Unit</span>
<span className="font-label-sm text-label-sm text-secondary font-mono">Online • 212°C</span>
</div>
</div>
</div>
</div>
</div>
{/*  Focused GMP Session Lock Modal Overlay  */}
<div className="fixed inset-0 z-50 flex items-center justify-center p-gutter bg-inverse-surface/60 backdrop-blur-sm transition-opacity">
<div className="relative w-full max-w-lg bg-surface-container-lowest rounded-xl shadow-xl overflow-hidden flex flex-col my-auto">
{/*  Top Brand Accent Strip  */}
<div className="h-2 w-full bg-gradient-to-r from-primary via-primary-container to-secondary"></div>
{/*  Modal Body  */}
<div className="p-space-lg flex flex-col space-y-space-md">
{/*  Header & Lock Protocol State  */}
<div className="flex items-start gap-space-md">
<div className="relative flex-shrink-0">
<div className="w-14 h-14 rounded-xl bg-surface-container flex items-center justify-center text-primary shadow-sm">
<span className="material-symbols-outlined text-[32px]">lock</span>
</div>
<span className="absolute -top-1 -right-1 flex h-3.5 w-3.5">
<span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-error opacity-75"></span>
<span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-error"></span>
</span>
</div>
<div className="flex-1 min-w-0">
<div className="flex items-center gap-2">
<h2 className="font-headline-lg text-headline-lg font-semibold text-on-surface leading-tight">Session Locked</h2>
<span className="px-2 py-0.5 rounded bg-surface-container font-label-sm text-label-sm text-primary font-mono font-semibold">21 CFR §11.200</span>
</div>
<p className="font-body-sm text-body-sm text-on-surface-variant mt-1 leading-normal">
              Session suspended following {policy.idleLockMinutes} minutes of cleanroom terminal inactivity in accordance with the configured security policy.
            </p>
</div>
</div>
{/*  Authenticated User Lineage Card  */}
<div className="p-space-md rounded-lg bg-surface-container-low flex flex-col space-y-2">
<div className="flex items-center justify-between">
<div className="flex items-center gap-3">
<div className="w-10 h-10 rounded-full bg-primary-container text-on-primary font-headline-sm text-headline-sm font-semibold flex items-center justify-center shadow-sm">
                {initials}
              </div>
<div className="flex flex-col">
<span className="font-headline-sm text-headline-sm font-semibold text-on-surface leading-tight">{currentUser?.fullName ?? "Unknown user"}</span>
<span className="font-caption text-caption text-on-surface-variant">{currentUser?.roles?.join(" / ") ?? "No role"} • {currentUser?.userId ?? ""}</span>
</div>
</div>
<span className="font-label-sm text-label-sm font-mono px-2 py-1 rounded bg-secondary-container text-on-secondary-container font-semibold">
              Session Secured
            </span>
</div>
</div>
{/*  Auto-Logoff Countdown Urgent Banner  */}
<div className="p-3.5 rounded-lg bg-error-container/50 flex items-start gap-3">
<span className="material-symbols-outlined text-error text-[22px] flex-shrink-0 mt-0.5">timer_off</span>
<div className="flex-1">
<div className="flex items-center justify-between">
<span className="font-headline-sm text-body-md font-semibold text-on-error-container">Forced Terminal Logoff Imminent</span>
<span className="font-label-lg text-label-lg font-mono font-bold text-error bg-surface-container-lowest px-2 py-0.5 rounded shadow-sm">{countdown}</span>
</div>
<p className="font-caption text-caption text-on-surface-variant mt-1">
              Unsaved local batch movements and draft scan verification inputs remain safeguarded, but the local workstation session will terminate to prevent unauthorized floor manipulation.
            </p>
</div>
</div>
{/*  Unlock Form  */}
<form className="space-y-space-md" onSubmit={handleUnlock}>
<div className="space-y-1.5">
<div className="flex items-center justify-between">
<label className="font-caption text-caption font-semibold uppercase tracking-wider text-on-surface-variant flex items-center gap-1" htmlFor="unlockPassword">
<span className="material-symbols-outlined text-[16px] text-primary">key</span>
                Re-Authentication Password
              </label>
</div>
<div className="relative flex items-center">
<input
  autoComplete="current-password"
  className="w-full h-11 px-3.5 pr-12 rounded-lg bg-surface-container-lowest text-on-surface font-body-md text-body-md outline-none focus:ring-2 focus:ring-primary shadow-sm transition-all"
  id="unlockPassword"
  placeholder="Enter password to resume active session"
  required
  type={showPassword ? "text" : "password"}
  value={password}
  onChange={(event) => setPassword(event.target.value)}
/>
<button
  aria-label="Toggle password visibility"
  className="absolute right-1 w-10 h-10 flex items-center justify-center text-on-surface-variant hover:text-on-surface min-h-[44px] min-w-[44px]"
  onClick={() => setShowPassword((v) => !v)}
  type="button"
>
<span className="material-symbols-outlined text-[20px]">{showPassword ? "visibility_off" : "visibility"}</span>
</button>
</div>
{error && (
<p className="font-caption text-caption text-error font-medium mt-1" role="alert">
                {error}
              </p>
)}
</div>
{/*  Action Buttons with GMP 44px min Hit Area  */}
<div className="flex flex-col sm:flex-row items-center gap-space-sm pt-1">
<button
  className="w-full sm:flex-1 min-h-[44px] px-5 py-2.5 rounded-lg bg-primary-container text-on-primary font-headline-sm text-body-md font-semibold flex items-center justify-center gap-2 hover:bg-primary transition-colors shadow-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed disabled:opacity-60"
  disabled={submitting || !currentUser}
  type="submit"
>
<span className="material-symbols-outlined text-[20px]">lock_open</span>
<span>{submitting ? "Verifying…" : "Unlock Session"}</span>
</button>
<button
  className="w-full sm:w-auto min-h-[44px] px-4 py-2.5 rounded-lg bg-surface-container text-on-surface hover:bg-surface-container-high font-body-md text-body-md font-medium flex items-center justify-center gap-1.5 transition-colors focus:outline-none"
  onClick={() => void handleLogout()}
  type="button"
>
<span className="material-symbols-outlined text-[18px] text-on-surface-variant">logout</span>
<span>Log Out Now</span>
</button>
</div>
</form>
{/*  Switch User Link  */}
<div className="flex items-center justify-center pt-1">
<button
  className="text-on-surface-variant hover:text-primary font-body-sm text-body-sm inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded hover:bg-surface-container-low transition-colors"
  onClick={() => void handleLogout()}
  type="button"
>
<span className="material-symbols-outlined text-[18px]">switch_account</span>
<span>Switch operator account</span>
</button>
</div>
{/*  Regulatory Immutable Trail Footer Note  */}
<div className="pt-space-sm bg-surface-container-lowest flex items-center justify-between text-on-surface-variant font-caption text-caption">
<div className="flex items-center gap-1.5">
<span className="material-symbols-outlined text-[16px] text-secondary">fingerprint</span>
<span>User ID: <strong className="font-mono text-on-surface">{currentUser?.userId ?? "—"}</strong></span>
</div>
<span className="font-mono text-on-surface-variant">21 CFR Part 11 Compliant</span>
</div>
</div>
</div>
</div>
      </div>

    </AppLayout>
  );
}
