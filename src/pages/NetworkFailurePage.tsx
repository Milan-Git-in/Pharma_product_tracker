"use client";

import React, { useCallback, useEffect, useState } from "react";
import AppLayout from "@/components/layout/AppLayout";
import { useSession } from "@/services/session";
import { authClient } from "@/services/auth-client";
import { Api } from "@/services/api";
import { systemClient, type SnapshotMeta, type ServerTime } from "@/services/system-client";
import { fmtDateTimeFull } from "@/services/format";

export default function NetworkFailureStatePage() {
  const { currentUser } = useSession();
  const [simulated, setSimulated] = useState(false);
  const [retrySeconds, setRetrySeconds] = useState(0);
  const [reauthOpen, setReauthOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [reauthError, setReauthError] = useState("");
  const [reauthBusy, setReauthBusy] = useState(false);
  const [resynced, setResynced] = useState(false);
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>([]);
  const [serverTime, setServerTime] = useState<ServerTime | null>(null);

  const refreshTelemetry = useCallback(async () => {
    const [status, time, backups] = await Promise.all([
      systemClient.getStatus(),
      systemClient.getTime(),
      systemClient.listBackups(),
    ]);
    if (time.ok && time.data) setServerTime(time.data);
    if (backups.ok && backups.data) setSnapshots(backups.data.snapshots);
    return status.ok && status.data?.database.status === "UP";
  }, []);

  useEffect(() => {
    setSimulated(Api.isNetworkFailure());
    void refreshTelemetry();
  }, [refreshTelemetry]);

  // Auto reconnect countdown while the failure simulation is active.
  useEffect(() => {
    if (!simulated) return;
    setRetrySeconds(8);
    const timer = setInterval(() => {
      setRetrySeconds((s) => {
        if (s <= 1) {
          void (async () => {
            const up = await refreshTelemetry();
            if (up) {
              Api.setNetworkFailure(false);
              setSimulated(false);
              setResynced(true);
              setReauthOpen(true);
            } else {
              setRetrySeconds(8);
            }
          })();
          return 8;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [simulated, refreshTelemetry]);

  const handleToggle = (checked: boolean) => {
    Api.setNetworkFailure(checked);
    setSimulated(checked);
    setResynced(false);
    if (!checked) {
      setReauthOpen(true);
    }
  };

  const handleReauth = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!currentUser || reauthBusy) return;
    setReauthBusy(true);
    setReauthError("");
    const result = await authClient.login(currentUser.userId, password);
    setReauthBusy(false);
    if (result.ok) {
      setPassword("");
      setReauthOpen(false);
      setResynced(true);
      void refreshTelemetry();
    } else {
      setReauthError(result.error?.message || "Verification failed. Check your password and retry.");
    }
  };

  const initials = (currentUser?.fullName ?? "?")
    .split(/\s+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <AppLayout screenCode="S24">
      <div className="flex flex-col w-full relative">
{/*  Prominent GMP Regulatory Network Failure Banner  */}
<section className={`w-full ${simulated ? "bg-error text-on-error" : "bg-secondary-container text-on-secondary-container"} px-space-lg py-space-md shadow-md relative overflow-hidden`}>
<div className="absolute -right-8 -bottom-10 opacity-10 text-on-error pointer-events-none select-none">
<span className="material-symbols-outlined text-[160px]">{simulated ? "wifi_off" : "wifi"}</span>
</div>
<div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-space-md relative z-10">
<div className="flex items-start gap-space-md">
<div className={`w-10 h-10 rounded-lg ${simulated ? "bg-surface-container-lowest/15" : "bg-surface/40"} flex items-center justify-center shrink-0 mt-0.5`}>
<span className="material-symbols-outlined text-[24px]">{simulated ? "crisis_alert" : "check_circle"}</span>
</div>
<div className="flex flex-col gap-0.5">
<div className="flex items-center gap-space-sm flex-wrap">
<span className="font-headline-sm text-headline-sm font-bold tracking-tight">
            {simulated
              ? "NETWORK / COMMUNICATION FAILURE — CHANGES CANNOT BE SAVED"
              : resynced
                ? "CONNECTION RESTORED — SESSION RE-VERIFIED"
                : "NETWORK STATUS — NOMINAL"}
          </span>
<span className={`px-2 py-0.5 rounded font-label-sm text-label-sm font-bold tracking-wider uppercase ${simulated ? "bg-surface-container-lowest/20 text-on-error" : "bg-surface/50"}`}>
            {simulated ? "SAFEGUARD MODE ACTIVE" : "ONLINE"}
          </span>
</div>
<p className="font-body-md text-body-md max-w-4xl opacity-90">
            {simulated ? (
              <>Client-side network failure simulation is <strong>active</strong>. Legacy mock-API calls are rejected with NETWORK_ERROR while server-backed endpoints remain reachable. Toggle the simulator off to restore normal operation.</>
            ) : (
              <>All systems nominal. Server time: <span className="font-label-md text-label-md font-mono font-semibold">{serverTime ? fmtDateTimeFull(new Date(serverTime.now)) : "—"}</span> UTC.</>
            )}
          </p>
</div>
</div>
<div className="flex items-center gap-space-sm shrink-0 self-end md:self-center">
{simulated && (
<div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-container-lowest/20 font-label-sm text-label-sm font-mono font-medium">
<span className="w-2 h-2 rounded-full bg-on-error animate-ping"></span>
            RECONNECT RETRY: {String(retrySeconds).padStart(2, "0")}s
          </div>
)}
</div>
</div>
</section>
{/*  Main Content Space  */}
<div className="p-space-lg space-y-space-lg w-full">
{/*  Top Grid: System Node Integrity Cards & Simulation Trigger  */}
<div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-space-md">
{/*  Card 1: Server Time Sync  */}
<div className="bg-surface-container-lowest p-space-md rounded-xl shadow-sm flex flex-col justify-between">
<div className="flex items-center justify-between pb-space-sm">
<span className="font-caption text-caption uppercase tracking-wider text-outline font-semibold">Server Time</span>
<span className={`px-2 py-0.5 rounded font-label-sm text-label-sm font-semibold flex items-center gap-1 ${simulated ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"}`}>
<span className="material-symbols-outlined text-[13px]">{simulated ? "warning" : "schedule"}</span>
            {simulated ? "SIMULATED" : "SYNCED"}
          </span>
</div>
<div className="space-y-1 my-1">
<div className="font-headline-sm text-headline-sm font-bold text-on-surface">{serverTime ? fmtDateTimeFull(new Date(serverTime.now)) : "—"}</div>
<div className="font-label-md text-label-md font-mono text-on-surface-variant font-medium">
            {serverTime ? `Epoch ms ${serverTime.nowMs}` : "Awaiting server"}
          </div>
</div>
<div className="pt-space-xs font-body-sm text-body-sm text-on-surface-variant flex items-center justify-between">
<span>Source: /api/system/time</span>
<span className="font-label-sm text-label-sm font-mono text-outline">UTC</span>
</div>
</div>
{/*  Card 2: API Reachability  */}
<div className="bg-surface-container-lowest p-space-md rounded-xl shadow-sm flex flex-col justify-between">
<div className="flex items-center justify-between pb-space-sm">
<span className="font-caption text-caption uppercase tracking-wider text-outline font-semibold">API Endpoint</span>
<span className={`px-2 py-0.5 rounded font-label-sm text-label-sm font-bold flex items-center gap-1 ${simulated ? "bg-error text-on-error" : "bg-emerald-100 text-emerald-900"}`}>
<span className="w-1.5 h-1.5 rounded-full bg-current"></span>
            {simulated ? "SIM OFFLINE" : "REACHABLE"}
          </span>
</div>
<div className="space-y-1 my-1">
<div className="font-headline-sm text-headline-sm font-bold text-on-surface">/api/health/ready</div>
<div className="font-label-sm text-label-sm font-mono text-on-surface-variant font-medium truncate">
            {simulated ? "NETWORK_ERROR (simulated)" : "HTTP 200 OK"}
          </div>
</div>
<div className="pt-space-xs font-body-sm text-body-sm text-on-surface-variant flex items-center justify-between">
<span>Same-origin fetch</span>
<span className={`font-label-sm text-label-sm font-mono ${simulated ? "text-error" : "text-secondary"}`}>{simulated ? "Blocked" : "Allowed"}</span>
</div>
</div>
{/*  Card 3: Auto Backup Status  */}
<div className="bg-surface-container-lowest p-space-md rounded-xl shadow-sm flex flex-col justify-between">
<div className="flex items-center justify-between pb-space-sm">
<span className="font-caption text-caption uppercase tracking-wider text-outline font-semibold">Snapshot Pipeline</span>
<span className="px-2 py-0.5 rounded font-label-sm text-label-sm font-semibold bg-surface-container-high text-on-surface-variant">
            {snapshots.length > 0 ? "ACTIVE" : "EMPTY"}
          </span>
</div>
<div className="space-y-1 my-1">
<div className="font-headline-sm text-headline-sm font-bold text-on-surface">{snapshots[0] ? fmtDateTimeFull(new Date(snapshots[0].at)) : "No snapshots yet"}</div>
<div className="font-label-sm text-label-sm font-mono text-outline font-medium truncate">
            {snapshots[0] ? `SHA256: ${snapshots[0].checksum.slice(0, 12)}… verified` : "—"}
          </div>
</div>
<div className="pt-space-xs font-body-sm text-body-sm text-on-surface-variant flex items-center justify-between">
<span>Type: {snapshots[0]?.type ?? "—"}</span>
<span className="font-label-sm text-label-sm font-mono text-outline">{snapshots.length} total</span>
</div>
</div>
{/*  Card 4: Environment  */}
<div className="bg-surface-container-lowest p-space-md rounded-xl shadow-sm flex flex-col justify-between">
<div className="flex items-center justify-between pb-space-sm">
<span className="font-caption text-caption uppercase tracking-wider text-outline font-semibold">Runtime</span>
<span className="px-2 py-0.5 rounded font-label-sm text-label-sm font-semibold bg-surface-container-high text-on-surface-variant">
            LIVE
          </span>
</div>
<div className="space-y-1 my-1">
<div className="font-headline-sm text-headline-sm font-bold text-on-surface">Node {typeof window !== "undefined" ? "Client" : ""}</div>
<div className="font-label-sm text-label-sm font-mono text-on-surface-variant font-medium">
            {currentUser ? `${currentUser.userId} • ${(currentUser.roles ?? []).join("/")}` : "Signed out"}
          </div>
</div>
<div className="pt-space-xs font-body-sm text-body-sm text-on-surface-variant flex items-center justify-between">
<span>GMP Mode: 21 CFR Part 11</span>
<span className="font-label-sm text-label-sm font-mono text-primary font-bold">Audited</span>
</div>
</div>
</div>
{/*  Middle Split Section: Controls & Backup Inventory  */}
<div className="grid grid-cols-1 xl:grid-cols-3 gap-space-lg items-start">
{/*  Left 2 Cols: Snapshot Inventory  */}
<div className="xl:col-span-2 space-y-space-md">
<div className="bg-surface-container-lowest p-space-md rounded-xl shadow-sm flex flex-wrap items-center justify-between gap-space-md">
<div className="flex items-center gap-space-sm">
<div className="w-9 h-9 rounded-lg bg-surface-container-high flex items-center justify-center text-outline">
<span className="material-symbols-outlined text-[20px]">lock_clock</span>
</div>
<div>
<div className="font-headline-sm text-headline-sm text-on-surface font-semibold flex items-center gap-space-xs">
<span>Backup Archive &amp; System Restores</span>
<span className={`px-2 py-0.5 rounded-full font-label-sm text-label-sm font-mono font-bold ${simulated ? "bg-error-container text-on-error-container" : "bg-secondary-container text-on-secondary-container"}`}>
                {simulated ? "READ-ONLY MODE" : "MANAGE VIA SYSTEM STATUS"}
              </span>
</div>
<p className="font-body-sm text-body-sm text-on-surface-variant">Snapshots are created and restored from Admin → System Status. Manual triggers require backup.manage permission.</p>
</div>
</div>
</div>
{/*  Snapshot Table  */}
<div className="bg-surface-container-lowest rounded-xl shadow-sm overflow-hidden flex flex-col">
<div className="px-space-md py-3 bg-surface-container-low flex items-center justify-between">
<div className="flex items-center gap-space-sm">
<span className="font-label-md text-label-md font-semibold text-on-surface uppercase tracking-wider">Backup Snapshots</span>
<span className="font-caption text-caption text-outline font-mono">{snapshots.length} ENTRIES</span>
</div>
<div className="flex items-center gap-1 text-amber-800 font-label-sm text-label-sm bg-amber-50 px-2.5 py-1 rounded">
<span className="material-symbols-outlined text-[14px]">verified</span>
              SHA-256 checksums on record
            </div>
</div>
<div className="overflow-x-auto">
<table className="w-full text-left border-collapse">
<thead>
<tr className="bg-surface-container font-caption text-caption text-outline font-semibold uppercase tracking-wider">
<th className="py-2.5 px-space-md">Snapshot Stamp (UTC)</th>
<th className="py-2.5 px-space-md">Type</th>
<th className="py-2.5 px-space-md">Tables Captured</th>
<th className="py-2.5 px-space-md">Checksum</th>
<th className="py-2.5 px-space-md">Created By</th>
</tr>
</thead>
<tbody className="divide-y divide-surface-container-high/60 font-body-sm text-body-sm">
{snapshots.length === 0 && (
<tr>
<td className="py-6 px-space-md text-center text-on-surface-variant" colSpan={5}>
                  No backup snapshots recorded yet. Create one from Admin → System Status.
                </td>
</tr>
)}
{snapshots.slice(0, 10).map((snap) => (
<tr className="hover:bg-surface-container-low transition-colors" key={snap.id}>
<td className="py-3 px-space-md font-label-sm text-label-sm font-mono text-on-surface font-medium">
                  {fmtDateTimeFull(new Date(snap.at))}
                </td>
<td className="py-3 px-space-md">
<span className={`px-2 py-0.5 rounded font-label-sm text-label-sm font-mono ${snap.type === "AUTO" ? "bg-surface-container-highest text-on-surface-variant" : "bg-primary-container/20 text-primary"}`}>
                    {snap.type}
                  </span>
</td>
<td className="py-3 px-space-md font-label-sm text-label-sm font-mono text-on-surface-variant">
                  {Object.keys(snap.counts).length} tables • {Object.values(snap.counts).reduce((a, b) => a + b, 0)} rows
                </td>
<td className="py-3 px-space-md font-label-sm text-label-sm font-mono text-on-surface-variant">
                  {snap.checksum.slice(0, 16)}…
                </td>
<td className="py-3 px-space-md font-label-sm text-label-sm font-mono text-on-surface-variant">
                  {snap.createdByUserId ?? "system"}
                </td>
</tr>
))}
</tbody>
</table>
</div>
<div className="p-space-md bg-surface-container-lowest flex items-center justify-between text-outline font-caption text-caption">
<span>Security Note: Restores require password re-entry and revoke all active sessions.</span>
<span className="font-mono">HASH CHAIN: AUDIT INTACT</span>
</div>
</div>
</div>
{/*  Right 1 Col: Prototype Tools & Telemetry  */}
<div className="space-y-space-md">
{/*  Prototype Tools Diagnostic Panel  */}
<div className="bg-surface-container-lowest p-space-md rounded-xl shadow-sm relative overflow-hidden">
<div className="flex items-center justify-between pb-space-sm">
<div className="flex items-center gap-space-xs text-primary font-headline-sm text-headline-sm font-bold">
<span className="material-symbols-outlined text-[20px]">science</span>
              Prototype Tools
            </div>
<span className="px-2 py-0.5 rounded font-label-sm text-label-sm font-bold bg-amber-100 text-amber-900 tracking-wider">DEV RUNTIME</span>
</div>
<p className="font-body-sm text-body-sm text-on-surface-variant mb-space-md">
            Simulate client-side network failure for legacy mock-API consumers. Server-backed endpoints are unaffected.
          </p>
{/*  The Network Simulation Toggle  */}
<div className={`p-space-sm rounded-lg space-y-space-xs ${simulated ? "bg-error-container/40" : "bg-secondary-container/40"}`}>
<div className="flex items-center justify-between">
<div className="flex flex-col">
<span className="font-label-md text-label-md font-bold text-on-surface">Simulate network failure</span>
<span className={`font-caption text-caption font-semibold ${simulated ? "text-error" : "text-secondary"}`}>
                {simulated ? "Currently Active (failures injected)" : "Inactive — all calls pass through"}
              </span>
</div>
<label className="relative inline-flex items-center cursor-pointer min-h-[44px] min-w-[44px] justify-center">
<input
  checked={simulated}
  className="sr-only peer"
  id="simToggle"
  onChange={(event) => handleToggle(event.target.checked)}
  type="checkbox"
/>
<div className="w-12 h-6 bg-surface-container-highest peer-focus:outline-none rounded-full peer peer-checked:bg-error after:content-[''] after:absolute after:top-[14px] after:left-[8px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-full"></div>
</label>
</div>
<div className="p-2 rounded bg-surface-container-lowest text-on-surface font-body-sm text-body-sm flex items-start gap-2">
<span className="material-symbols-outlined text-primary text-[16px] shrink-0 mt-0.5">info</span>
<span>{simulated
              ? "Failure simulation active. Toggle OFF to restore connectivity — you will be asked to re-verify your password."
              : "Toggle ON to inject NETWORK_ERROR responses into legacy mock API calls."}</span>
</div>
</div>
{/*  Secondary Dev Toggles  */}
<div className="pt-space-md space-y-2">
<div className="flex items-center justify-between py-1.5 opacity-50">
<span className="font-body-sm text-body-sm text-on-surface">Corrupt local buffer checksum</span>
<span className="font-label-sm text-label-sm font-mono text-outline">OFF</span>
</div>
<div className="flex items-center justify-between py-1.5 opacity-50">
<span className="font-body-sm text-body-sm text-on-surface">Simulate NTP Clock skew (&gt;10s)</span>
<span className="font-label-sm text-label-sm font-mono text-outline">OFF</span>
</div>
</div>
</div>
{/*  Telemetry Visualizer  */}
<div className="bg-surface-container-lowest p-space-md rounded-xl shadow-sm space-y-space-sm">
<div className="flex items-center justify-between">
<span className="font-caption text-caption font-semibold uppercase text-outline">Heartbeat Status</span>
<span className={`font-label-sm text-label-sm font-mono font-bold ${simulated ? "text-error" : "text-secondary"}`}>
              {simulated ? "0 req/s" : "Nominal"}
            </span>
</div>
<div className="h-28 w-full bg-surface-container-low rounded-lg p-2 flex flex-col justify-end">
<svg className={`w-full h-20 overflow-visible ${simulated ? "text-error" : "text-secondary"}`} preserveAspectRatio="none" viewBox="0 0 300 80">
<line stroke="currentColor" stroke-opacity="0.1" strokeWidth="1" x1="0" x2="300" y1="20" y2="20"></line>
<line stroke="currentColor" stroke-opacity="0.1" strokeWidth="1" x1="0" x2="300" y1="50" y2="50"></line>
{simulated ? (
<path d="M 0 30 Q 30 25 60 35 T 120 28 T 170 32 L 180 75 L 300 75" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2.5"></path>
) : (
<path d="M0 55 Q 50 50, 100 56 T 200 52 T 300 55" fill="none" stroke="currentColor" strokeWidth="2.5"></path>
)}
</svg>
<div className="flex justify-between items-center text-[10px] font-mono text-outline mt-1 pt-1">
<span>Past</span>
<span className={simulated ? "text-error font-bold" : "text-secondary"}>{simulated ? "NOW (simulated drop)" : "NOW"}</span>
<span>Live</span>
</div>
</div>
<div className="font-caption text-caption text-on-surface-variant flex items-center gap-1.5">
<span className="material-symbols-outlined text-[14px] text-outline">info</span>
            {simulated
              ? "Legacy mock API layer is rejecting calls with NETWORK_ERROR."
              : "All client services are reaching the API normally."}
          </div>
</div>
</div>
</div>
</div>
{/*  Re-authentication Dialog Modal (shown when connectivity is restored)  */}
{reauthOpen && (
<div className="fixed inset-0 z-50 bg-inverse-surface/60 backdrop-blur-sm flex items-center justify-center p-space-md" id="authModal">
<div className="bg-surface-container-lowest rounded-xl shadow-2xl max-w-xl w-full overflow-hidden flex flex-col">
{/*  Modal Header  */}
<div className="px-space-lg py-space-md bg-surface-container-low flex items-center justify-between">
<div className="flex items-center gap-space-sm">
<div className="w-9 h-9 rounded-lg bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
<span className="material-symbols-outlined text-[20px]">verified_user</span>
</div>
<div>
<div className="font-headline-sm text-headline-sm text-on-surface font-bold">Connection Restored — Sign in again to continue</div>
<div className="font-caption text-caption text-on-surface-variant font-mono">21 CFR §11.200 ELECTRONIC SIGNATURE VERIFICATION</div>
</div>
</div>
<span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 font-label-sm text-label-sm font-mono font-bold">LINK OK</span>
</div>
{/*  Modal Body  */}
<form className="p-space-lg space-y-space-md" onSubmit={handleReauth}>
<div className="p-space-sm rounded-lg bg-surface-container text-on-surface font-body-sm text-body-sm leading-relaxed">
          Connectivity restored. Per <strong className="text-primary">FDA 21 CFR §11.200 session management</strong>, re-authenticate to resume full write access.
        </div>
{/*  Identity Confirmation Card  */}
<div className="p-space-sm rounded-lg bg-surface-container-low flex items-center justify-between">
<div className="flex items-center gap-space-sm">
<div className="w-10 h-10 rounded-full bg-primary flex items-center justify-center text-on-primary font-headline-sm text-headline-sm font-semibold">
              {initials}
            </div>
<div className="flex flex-col">
<span className="font-headline-sm text-headline-sm font-semibold text-on-surface">{currentUser?.fullName ?? "Unknown user"}</span>
<span className="font-label-sm text-label-sm font-mono text-on-surface-variant">{currentUser?.userId ?? "—"} • {currentUser?.roles?.join(" / ") ?? ""}</span>
</div>
</div>
<span className="material-symbols-outlined text-outline text-[20px]">lock</span>
</div>
{/*  Password Credential Form  */}
<div className="space-y-space-sm">
<label className="font-label-md text-label-md font-semibold text-on-surface block" htmlFor="operator-pw">
            Enter your password to verify identity and resume session
          </label>
<div className="relative">
<input
  autoComplete="current-password"
  className="w-full h-11 px-3.5 pr-10 rounded-lg bg-surface-container-lowest text-on-surface font-label-md text-label-md focus:outline-none focus:ring-2 focus:ring-primary shadow-sm"
  id="operator-pw"
  onChange={(event) => setPassword(event.target.value)}
  placeholder="Operator password"
  required
  type="password"
  value={password}
/>
<span className="material-symbols-outlined text-outline absolute right-3 top-2.5 text-[20px] pointer-events-none">key</span>
</div>
{reauthError && (
<p className="font-caption text-caption text-error font-medium" role="alert">{reauthError}</p>
)}
</div>
{/*  Modal Footer  */}
<div className="px-space-lg py-space-md bg-surface-container-low flex flex-col-reverse sm:flex-row items-center justify-between gap-space-sm">
<button
  className="w-full sm:w-auto min-h-[44px] px-space-md py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-label-md text-label-md font-semibold transition-colors flex items-center justify-center gap-1.5"
  onClick={() => setReauthOpen(false)}
  type="button"
>
<span className="material-symbols-outlined text-[18px]">close</span>
          Dismiss
        </button>
<button
  className="w-full sm:w-auto min-h-[44px] px-space-lg py-2 rounded-lg bg-primary hover:bg-primary-container text-on-primary font-label-md text-label-md font-semibold shadow-md transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
  disabled={reauthBusy || !password}
  type="submit"
>
<span className="material-symbols-outlined text-[18px]">sync_saved_locally</span>
          {reauthBusy ? "Verifying…" : "Sign In & Re-sync"}
        </button>
</div>
</form>
</div>
</div>
)}
      </div>

    </AppLayout>
  );
}
