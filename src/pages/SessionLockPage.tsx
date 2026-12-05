"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AppLayout from "@/components/layout/AppLayout";
import { useSession } from "@/services/session";
import { authClient } from "@/services/auth-client";
import { systemClient } from "@/services/system-client";
import { bindersClient } from "@/services/binders-client";
import { monitoringClient } from "@/services/monitoring-client";
import type { Binder } from "@/domain/types";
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
  const [recentBinders, setRecentBinders] = useState<Binder[]>([]);
  const [openAlerts, setOpenAlerts] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    systemClient.getSecurityPolicy().then((res) => {
      if (!cancelled && res.ok && res.data?.policy) {
        setPolicy(res.data.policy);
        setSecondsLeft(res.data.policy.autoLogoffAfterLockMinutes * 60);
      }
    });
    bindersClient.getBinders().then((res) => {
      if (cancelled || !res.ok || !res.data) return;
      const sorted = [...res.data].sort(
        (a, b) => Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt),
      );
      setRecentBinders(sorted.slice(0, 6));
    });
    monitoringClient.getAlerts().then((res) => {
      if (cancelled || !res.ok || !res.data) return;
      setOpenAlerts(res.data.alerts.length);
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
{/*  In-flight Dashboard Content (live snapshot behind the lock overlay)  */}
<div aria-hidden="true" className="w-full space-y-space-md opacity-45 pointer-events-none select-none transition duration-300 filter blur-[1.5px]">
{/*  Top KPI & Operational Context Bar  */}
<div className="grid grid-cols-1 md:grid-cols-4 gap-gutter">
<div className="bg-surface-container-lowest p-space-md rounded-lg shadow-sm flex items-center justify-between">
<div>
<span className="font-caption text-caption text-on-surface-variant uppercase tracking-wider block">Active Batches</span>
<span className="font-headline-sm text-headline-sm text-primary font-semibold">{recentBinders.length}</span>
<span className="font-label-sm text-label-sm text-secondary block mt-0.5">Tracked in your scope</span>
</div>
<div className="w-10 h-10 rounded-full bg-secondary-container flex items-center justify-center text-on-secondary-container">
<span className="material-symbols-outlined text-[22px]">precision_manufacturing</span>
</div>
</div>
<div className="bg-surface-container-lowest p-space-md rounded-lg shadow-sm flex items-center justify-between">
<div>
<span className="font-caption text-caption text-on-surface-variant uppercase tracking-wider block">Latest Batch</span>
<span className="font-label-lg text-label-lg font-mono text-on-surface font-semibold truncate max-w-[160px]">{recentBinders[0]?.batchNo ?? "—"}</span>
<span className="font-body-sm text-body-sm text-on-surface-variant block truncate max-w-[160px]">{recentBinders[0]?.productName ?? "No batches yet"}</span>
</div>
<div className="w-10 h-10 rounded-full bg-surface-container-high flex items-center justify-center text-primary">
<span className="material-symbols-outlined text-[22px]">medication</span>
</div>
</div>
<div className="bg-surface-container-lowest p-space-md rounded-lg shadow-sm flex items-center justify-between">
<div>
<span className="font-caption text-caption text-on-surface-variant uppercase tracking-wider block">Open Hold Alerts</span>
<span className={`font-label-lg text-label-lg font-mono font-semibold ${(openAlerts ?? 0) > 0 ? "text-error" : "text-on-surface"}`}>{openAlerts ?? "—"}</span>
<span className="font-caption text-caption text-on-surface-variant block">{(openAlerts ?? 0) > 0 ? "Requires QA review" : "All clocks nominal"}</span>
</div>
<div className="w-10 h-10 rounded-full bg-surface-container-high flex items-center justify-center text-on-surface-variant">
<span className="material-symbols-outlined text-[22px]">sensors</span>
</div>
</div>
<div className="bg-surface-container-lowest p-space-md rounded-lg shadow-sm flex items-center justify-between">
<div>
<span className="font-caption text-caption text-on-surface-variant uppercase tracking-wider block">Signed-in Operator</span>
<span className="font-label-lg text-label-lg font-mono text-on-surface truncate max-w-[160px]">{currentUser?.userId ?? "—"}</span>
<span className="font-label-sm text-label-sm text-on-surface-variant">{currentUser?.fullName ?? ""}</span>
</div>
<div className="w-10 h-10 rounded-full bg-surface-container-high flex items-center justify-center text-on-surface-variant">
<span className="material-symbols-outlined text-[22px]">desktop_windows</span>
</div>
</div>
</div>
{/*  Active Batches Tracking Table  */}
<div className="bg-surface-container-lowest rounded-lg shadow-sm overflow-hidden">
<div className="p-space-md bg-surface-container-low flex items-center justify-between">
<div className="flex items-center gap-space-sm">
<span className="material-symbols-outlined text-primary text-[20px]">view_timeline</span>
<span className="font-headline-sm text-headline-sm text-on-surface font-semibold">Recently Updated Batches</span>
<span className="font-label-sm text-label-sm px-2 py-0.5 rounded bg-surface-variant text-on-surface-variant font-mono">Live data</span>
</div>
</div>
{recentBinders.length === 0 ? (
<p className="p-4 font-body-sm text-body-sm text-on-surface-variant">No batch records in scope.</p>
) : (
<div className="overflow-x-auto">
<table className="w-full text-left">
<thead>
<tr className="bg-surface-container-low/50 text-on-surface-variant font-caption text-caption uppercase tracking-wider">
<th className="py-3 px-4">Lot Number</th>
<th className="py-3 px-4">Batch Number</th>
<th className="py-3 px-4">Product</th>
<th className="py-3 px-4">Current Stage</th>
<th className="py-3 px-4">Last Updated</th>
</tr>
</thead>
<tbody className="divide-y divide-surface-container font-body-sm text-body-sm">
{recentBinders.map((binder) => (
<tr className="bg-surface-container-lowest" key={binder.id}>
<td className="py-3.5 px-4 font-label-md text-label-md font-mono font-semibold text-primary">{binder.lotNo}</td>
<td className="py-3.5 px-4 font-label-md text-label-md font-mono text-on-surface">{binder.batchNo}</td>
<td className="py-3.5 px-4 font-medium text-on-surface">{binder.productName}{binder.strength ? <span className="block font-caption text-caption text-on-surface-variant">{binder.strength}</span> : null}</td>
<td className="py-3.5 px-4">
<span className="font-semibold text-on-surface">{binder.stageSummary || binder.stageId}</span>
</td>
<td className="py-3.5 px-4 font-label-sm text-label-sm font-mono text-on-surface-variant">
{new Date(binder.updatedAt || binder.createdAt).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}
</td>
</tr>
))}
</tbody>
</table>
</div>
)}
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
  className="w-full h-11 px-3.5 pr-12 rounded-lg bg-surface-container-lowest text-on-surface font-body-md text-body-md outline-none focus:ring-2 focus:ring-primary shadow-sm transition"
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
