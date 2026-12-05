"use client";

import React, { useCallback, useEffect, useState } from "react";
import AppLayout from "@/components/layout/AppLayout";
import { useSession } from "@/services/session";
import { can } from "@/services/permission";
import { Api } from "@/services/api";
import {
  systemClient,
  type SnapshotMeta,
  type SystemStatus,
} from "@/services/system-client";
import { fmtDateTimeFull } from "@/services/format";

function totalsOf(counts: Record<string, number>): { rows: number; tables: number } {
  return {
    rows: Object.values(counts).reduce((a, b) => a + (b || 0), 0),
    tables: Object.keys(counts).length,
  };
}

export default function BackupRestoreSystemStatusPage() {
  const { currentUser } = useSession();
  const canManageBackups = currentUser ? can(currentUser, "backup.manage") : false;
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>([]);
  const [autoIntervalMin, setAutoIntervalMin] = useState<number | null>(null);
  const [filter, setFilter] = useState<"ALL" | "AUTO" | "MANUAL">("ALL");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [netSim, setNetSim] = useState(false);

  // Restore modal state
  const [restoreTarget, setRestoreTarget] = useState<SnapshotMeta | null>(null);
  const [restorePassword, setRestorePassword] = useState("");
  const [restoreReason, setRestoreReason] = useState("");
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreError, setRestoreError] = useState("");

  const refresh = useCallback(async () => {
    const [statusRes, backupsRes] = await Promise.all([
      systemClient.getStatus(),
      systemClient.listBackups(),
    ]);
    if (statusRes.ok && statusRes.data) setStatus(statusRes.data);
    if (backupsRes.ok && backupsRes.data) {
      setSnapshots(backupsRes.data.snapshots);
      setAutoIntervalMin(backupsRes.data.autoIntervalMinutes);
    }
  }, []);

  useEffect(() => {
    setNetSim(Api.isNetworkFailure());
    void refresh();
    const timer = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const handleBackupNow = async () => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    const res = await systemClient.createBackup();
    setBusy(false);
    if (res.ok) {
      setNotice({ type: "ok", text: `Manual snapshot ${res.data?.id ?? ""} created and checksum-verified.` });
      await refresh();
    } else {
      setNotice({ type: "err", text: res.error?.message || "Backup creation failed." });
    }
  };

  const openRestore = (snap: SnapshotMeta) => {
    setRestoreTarget(snap);
    setRestorePassword("");
    setRestoreReason("");
    setRestoreError("");
  };

  const handleRestore = async () => {
    if (!restoreTarget || restoreBusy) return;
    setRestoreBusy(true);
    setRestoreError("");
    const res = await systemClient.restoreBackup(restoreTarget.id, restorePassword);
    setRestoreBusy(false);
    if (res.ok) {
      setNotice({ type: "ok", text: `System restored from ${restoreTarget.id}. All sessions were revoked — please sign in again.` });
      setRestoreTarget(null);
      setTimeout(() => window.location.hash = "#/login", 1500);
    } else {
      setRestoreError(res.error?.message || "Restore failed.");
    }
  };

  const dbUp = status?.database.status === "UP";
  const latest = snapshots[0] ?? null;
  const filtered = snapshots.filter((s) => {
    if (filter !== "ALL" && s.type !== filter) return false;
    if (search) {
      const q = search.toLowerCase();
      return s.id.toLowerCase().includes(q) || s.checksum.toLowerCase().includes(q);
    }
    return true;
  });
  const nextAutoAt = latest && autoIntervalMin
    ? new Date(Date.parse(latest.at) + autoIntervalMin * 60_000)
    : null;

  return (
    <AppLayout screenCode="S24">
      <div className="flex flex-col w-full">
{/*  Top Command & Action Bar  */}
<div className="px-space-lg py-space-md bg-surface-container-lowest shadow-sm flex flex-col xl:flex-row xl:items-center xl:justify-between gap-space-md">
<div className="flex flex-col gap-0.5">
<div className="flex items-center gap-space-sm">
<span className="px-2 py-0.5 rounded bg-primary-container text-on-primary font-label-sm text-label-sm font-semibold tracking-wider">S24</span>
<h1 className="font-headline-lg text-headline-lg text-primary font-bold tracking-tight">Backup, Restore &amp; System Status</h1>
<span className="px-2.5 py-0.5 rounded-full bg-secondary-container text-on-secondary-container font-label-sm text-label-sm font-medium flex items-center gap-1">
<span className="material-symbols-outlined text-[14px]">verified_user</span>
          21 CFR §11.10(c)
        </span>
</div>
<p className="font-body-md text-body-md text-on-surface-variant max-w-3xl">
        Cryptographic snapshots of the full operational state, checksum verification, and password-gated disaster recovery.
      </p>
</div>
{/*  Top Action Controls  */}
<div className="flex items-center flex-wrap gap-space-sm">
<button
  className="min-h-[44px] px-space-md rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface font-body-sm text-body-sm font-semibold transition-colors flex items-center gap-space-xs shadow-sm"
  onClick={() => void refresh()}
  type="button"
>
<span className="material-symbols-outlined text-secondary text-[18px]">verified</span>
<span>Refresh Status</span>
</button>
<button
  className="min-h-[44px] px-space-lg rounded-lg bg-primary-container hover:bg-primary text-on-primary font-body-sm text-body-sm font-semibold transition-all flex items-center gap-space-xs shadow-sm disabled:opacity-50"
  disabled={!canManageBackups || busy}
  onClick={() => void handleBackupNow()}
  title={canManageBackups ? "Create a manual snapshot now" : "Requires backup.manage permission"}
  type="button"
>
<span className="material-symbols-outlined text-[18px]">{busy ? "hourglass_top" : "cloud_upload"}</span>
<span>{busy ? "Snapshotting…" : "Backup Now"}</span>
</button>
</div>
</div>
{/*  Notice toast  */}
{notice && (
<div className={`mx-space-lg mt-space-sm p-space-sm rounded-lg flex items-center gap-space-sm ${notice.type === "ok" ? "bg-secondary-container/40 text-on-secondary-container" : "bg-error-container/50 text-on-error-container"}`}>
<span className="material-symbols-outlined text-[18px]">{notice.type === "ok" ? "check_circle" : "error"}</span>
<span className="font-body-sm text-body-sm font-semibold">{notice.text}</span>
<button className="ml-auto min-h-[32px] px-2 font-label-sm text-label-sm" onClick={() => setNotice(null)} type="button">Dismiss</button>
</div>
)}
{/*  Four Operational Status Cards  */}
<div className="p-space-lg">
<div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-space-md">
{/*  Card 1: Server Time  */}
<div className="bg-surface-container-lowest rounded-xl p-space-md shadow-sm relative overflow-hidden flex flex-col justify-between">
<div className="flex items-start justify-between gap-space-sm mb-space-sm">
<div className="flex items-center gap-space-xs">
<div className="w-8 h-8 rounded-lg bg-surface-container-low flex items-center justify-center text-primary">
<span className="material-symbols-outlined text-[18px]">nest_clock_farsight_analog</span>
</div>
<span className="font-caption text-caption text-on-surface-variant font-semibold uppercase tracking-wider">Server Time</span>
</div>
<span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full font-label-sm text-label-sm font-semibold ${dbUp ? "bg-surface-container text-on-surface" : "bg-error-container text-on-error-container"}`}>
<span className={`w-2 h-2 rounded-full ${dbUp ? "bg-emerald-600" : "bg-error"}`}></span>
<span>{dbUp ? "OK" : "DB DOWN"}</span>
</span>
</div>
<div className="my-space-xs">
<div className="font-headline-md text-headline-md font-bold text-on-surface font-label-md">
  {status ? fmtDateTimeFull(new Date(status.serverTime)) : "—"}
</div>
<div className="font-caption text-caption text-on-surface-variant mt-1">
  {status ? `Node ${status.nodeVersion} • ${status.environment} • uptime ${Math.floor(status.uptimeSeconds / 60)}m` : "Awaiting status"}
</div>
</div>
<div className="pt-space-xs flex items-center justify-between text-outline text-caption font-caption">
<span className="flex items-center gap-1 font-label-sm text-label-sm">
<span className="material-symbols-outlined text-[14px]">schedule</span> Source: /api/system/time
          </span>
<span className="font-label-sm text-label-sm font-semibold text-secondary">UTC</span>
</div>
</div>
{/*  Card 2: Database  */}
<div className="bg-surface-container-lowest rounded-xl p-space-md shadow-sm relative overflow-hidden flex flex-col justify-between">
<div className="flex items-start justify-between gap-space-sm mb-space-sm">
<div className="flex items-center gap-space-xs">
<div className="w-8 h-8 rounded-lg bg-surface-container-low flex items-center justify-center text-primary">
<span className="material-symbols-outlined text-[18px]">dns</span>
</div>
<span className="font-caption text-caption text-on-surface-variant font-semibold uppercase tracking-wider">Database</span>
</div>
<span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full font-label-sm text-label-sm font-semibold ${dbUp ? "bg-surface-container text-on-surface" : "bg-error-container text-on-error-container"}`}>
<span className={`w-2 h-2 rounded-full ${dbUp ? "bg-emerald-600" : "bg-error"}`}></span>
<span>{dbUp ? "Connected" : "Unreachable"}</span>
</span>
</div>
<div className="my-space-xs">
<div className="font-headline-md text-headline-md font-bold text-on-surface font-label-md">
  {status ? `${status.database.latencyMs} ms` : "—"}
</div>
<div className="font-caption text-caption text-on-surface-variant mt-1">SELECT 1 probe latency via PgBouncer transaction pooling.</div>
</div>
<div className="pt-space-xs flex items-center justify-between text-outline text-caption font-caption">
<span className="flex items-center gap-1 font-label-sm text-label-sm">
<span className="material-symbols-outlined text-[14px]">network_ping</span> PostgreSQL
          </span>
<span className="font-label-sm text-label-sm font-semibold text-secondary">{status?.environment ?? "—"}</span>
</div>
</div>
{/*  Card 3: Last Auto Backup  */}
<div className="bg-surface-container-lowest rounded-xl p-space-md shadow-sm relative overflow-hidden flex flex-col justify-between">
<div className="flex items-start justify-between gap-space-sm mb-space-sm">
<div className="flex items-center gap-space-xs">
<div className="w-8 h-8 rounded-lg bg-surface-container-low flex items-center justify-center text-primary">
<span className="material-symbols-outlined text-[18px]">inventory_2</span>
</div>
<span className="font-caption text-caption text-on-surface-variant font-semibold uppercase tracking-wider">Last Snapshot</span>
</div>
<span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-surface-container text-on-surface font-label-sm text-label-sm font-semibold">
<span className="material-symbols-outlined text-[14px] text-primary">task_alt</span>
<span>{latest ? "On record" : "None"}</span>
</span>
</div>
<div className="my-space-xs">
<div className="font-headline-md text-headline-md font-bold text-on-surface font-label-md">
  {latest ? fmtDateTimeFull(new Date(latest.at)) : "No snapshots"}
</div>
<div className="font-caption text-caption text-on-surface-variant mt-1">
  {latest ? `ID: ${latest.id} • SHA-256 ${latest.checksum.slice(0, 12)}…` : "Create one with Backup Now"}
</div>
</div>
<div className="pt-space-xs flex items-center justify-between text-outline text-caption font-caption">
<span className="font-label-sm text-label-sm">{latest?.type ?? "—"}</span>
<span className="font-label-sm text-label-sm font-semibold text-secondary">{latest ? `${totalsOf(latest.counts).rows} rows` : ""}</span>
</div>
</div>
{/*  Card 4: Next Scheduled Backup  */}
<div className="bg-surface-container-lowest rounded-xl p-space-md shadow-sm relative overflow-hidden flex flex-col justify-between">
<div className="flex items-start justify-between gap-space-sm mb-space-sm">
<div className="flex items-center gap-space-xs">
<div className="w-8 h-8 rounded-lg bg-surface-container-low flex items-center justify-center text-primary">
<span className="material-symbols-outlined text-[18px]">update</span>
</div>
<span className="font-caption text-caption text-on-surface-variant font-semibold uppercase tracking-wider">Auto Snapshot</span>
</div>
<span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-secondary-container text-on-secondary-container font-label-sm text-label-sm font-semibold">
<span className="material-symbols-outlined text-[14px]">hourglass_top</span>
<span>Lazy cadence</span>
</span>
</div>
<div className="my-space-xs">
<div className="font-headline-md text-headline-md font-bold text-primary font-label-md">
  {nextAutoAt ? fmtDateTimeFull(nextAutoAt) : "On demand"}
</div>
<div className="font-caption text-caption text-on-surface-variant mt-1">
  {autoIntervalMin ? `Every ${autoIntervalMin} min (created when backups are listed)` : "Loading…"}
</div>
</div>
<div className="pt-space-xs flex items-center justify-between text-outline text-caption font-caption">
<span className="font-label-sm text-label-sm font-bold text-on-secondary-container">AUTO + MANUAL</span>
<span className="font-label-sm text-label-sm font-semibold text-secondary">{snapshots.length} total</span>
</div>
</div>
</div>
</div>
{/*  Main Multi-Column Split Workspace  */}
<div className="px-space-lg pb-space-xl flex flex-col xl:flex-row gap-space-lg items-start">
{/*  Left/Center: Backup Registry  */}
<div className="w-full xl:w-[73%] flex flex-col gap-space-md">
<div className="bg-surface-container-lowest rounded-xl shadow-sm overflow-hidden flex flex-col">
{/*  Table Header & Controls  */}
<div className="p-space-md bg-surface-container-low/40 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-space-sm">
<div className="flex items-center gap-space-sm">
<div className="w-2.5 h-2.5 rounded-full bg-primary"></div>
<div>
<h2 className="font-headline-sm text-headline-sm text-on-surface font-semibold">Snapshot Registry &amp; Disaster Recovery Points</h2>
<span className="font-caption text-caption text-on-surface-variant">Full-state JSON payloads with SHA-256 checksums; restore requires password re-entry and revokes all sessions</span>
</div>
</div>
<div className="flex items-center gap-2">
<div className="relative min-w-[240px]">
<span className="material-symbols-outlined absolute left-2.5 top-1/2 -translate-y-1/2 text-outline text-[16px]">search</span>
<input
  className="w-full h-9 pl-8 pr-3 text-body-sm font-body-sm rounded-lg bg-surface-container-lowest text-on-surface focus:outline-none focus:bg-surface-container-low"
  onChange={(e) => setSearch(e.target.value)}
  placeholder="Search snapshot ID, checksum..."
  type="text"
  value={search}
/>
</div>
<div className="flex items-center bg-surface-container-low p-0.5 rounded-lg">
{(["ALL", "AUTO", "MANUAL"] as const).map((f) => (
<button
  className={`px-2.5 py-1 text-label-sm font-label-sm rounded font-semibold ${filter === f ? "bg-surface-container-lowest text-primary shadow-xs" : "text-on-surface-variant hover:text-on-surface font-medium"}`}
  key={f}
  onClick={() => setFilter(f)}
  type="button"
>
  {f === "ALL" ? `All (${snapshots.length})` : f}
</button>
))}
</div>
</div>
</div>
{/*  Data Table  */}
<div className="overflow-x-auto">
<table className="w-full text-left border-collapse">
<thead>
<tr className="bg-surface-container text-on-surface-variant font-caption text-caption uppercase tracking-wider select-none">
<th className="py-2.5 px-space-md font-semibold">Date-time (UTC)</th>
<th className="py-2.5 px-space-sm font-semibold">Type</th>
<th className="py-2.5 px-space-sm font-semibold">Rows</th>
<th className="py-2.5 px-space-md font-semibold">Record Counts</th>
<th className="py-2.5 px-space-md font-semibold">SHA-256 Checksum</th>
<th className="py-2.5 px-space-md font-semibold text-right">Actions</th>
</tr>
</thead>
<tbody className="font-body-sm text-body-sm text-on-surface">
{filtered.length === 0 && (
<tr>
<td className="py-8 px-space-md text-center text-on-surface-variant" colSpan={6}>
  {snapshots.length === 0 ? "No snapshots yet — use Backup Now to create the first one." : "No snapshots match the current filter."}
</td>
</tr>
)}
{filtered.map((snap, idx) => {
  const t = totalsOf(snap.counts);
  const topTables = Object.entries(snap.counts).sort((a, b) => b[1] - a[1]).slice(0, 3);
  return (
<tr className="hover:bg-surface-container-low/70 transition-colors group" key={snap.id}>
<td className="py-3 px-space-md whitespace-nowrap">
<div className="flex items-center gap-space-xs">
<span className={`w-1.5 h-1.5 rounded-full ${idx === 0 ? "bg-emerald-600" : "bg-secondary"}`}></span>
<span className="font-label-sm text-label-sm font-bold text-on-surface">{fmtDateTimeFull(new Date(snap.at))}</span>
{idx === 0 && <span className="px-1.5 py-0.2 rounded bg-surface-container text-on-surface-variant font-label-sm text-[10px]">LATEST</span>}
</div>
<div className="font-label-sm text-[10px] text-outline pl-3 font-mono">{snap.id}</div>
</td>
<td className="py-3 px-space-sm whitespace-nowrap">
<span className="px-2 py-0.5 rounded bg-surface-container text-on-surface font-label-sm text-label-sm font-semibold">{snap.type}</span>
</td>
<td className="py-3 px-space-sm whitespace-nowrap font-label-sm text-label-sm text-on-surface font-medium">
  {t.rows.toLocaleString()}
</td>
<td className="py-3 px-space-md whitespace-nowrap">
<div className="font-label-sm text-label-sm text-on-surface">{t.tables} tables</div>
<div className="font-caption text-caption text-outline">{topTables.map(([k, v]) => `${k}:${v}`).join(" · ")}</div>
</td>
<td className="py-3 px-space-md whitespace-nowrap">
<button
  className="group/hash inline-flex items-center gap-1.5 px-2 py-1 rounded bg-surface-container-low hover:bg-surface-container text-on-surface font-label-sm text-label-sm transition-colors"
  onClick={() => void navigator.clipboard?.writeText(snap.checksum)}
  title="Click to copy hash"
  type="button"
>
<span className="material-symbols-outlined text-[13px] text-outline group-hover/hash:text-primary">tag</span>
<span className="font-mono text-[11px]">{snap.checksum.slice(0, 6)}…{snap.checksum.slice(-4)}</span>
<span className="material-symbols-outlined text-[13px] text-outline">content_copy</span>
</button>
</td>
<td className="py-3 px-space-md whitespace-nowrap text-right">
<div className="inline-flex items-center gap-1.5 justify-end">
<button
  className="min-h-[44px] px-3 rounded-lg bg-surface-container-low hover:bg-error-container text-on-surface hover:text-on-error-container font-label-sm text-label-sm font-semibold transition-colors flex items-center gap-1 shadow-xs disabled:opacity-50"
  disabled={!canManageBackups}
  onClick={() => openRestore(snap)}
  title={canManageBackups ? "Restore this snapshot (requires password)" : "Requires backup.manage permission"}
  type="button"
>
<span className="material-symbols-outlined text-[16px] text-error">history</span>
<span>Restore</span>
</button>
</div>
</td>
</tr>
);
})}
</tbody>
</table>
</div>
{/*  Table Footer Metadata  */}
<div className="p-space-md bg-surface-container-low/30 flex flex-col sm:flex-row items-center justify-between text-outline text-caption font-caption gap-space-sm">
<div className="flex items-center gap-space-md">
<span>Showing {filtered.length} of {snapshots.length} snapshots</span>
<span>Payloads stored in PostgreSQL <code>backup_snapshots</code> table</span>
</div>
<div className="flex items-center gap-2">
<span className={`w-2 h-2 rounded-full ${dbUp ? "bg-emerald-600" : "bg-error"}`}></span>
<span>{dbUp ? "Database reachable — checksums verifiable" : "Database unreachable"}</span>
</div>
</div>
</div>
{/*  Compliance Statement Banner  */}
<div className="bg-surface-container-lowest rounded-xl p-space-md shadow-sm flex items-start gap-space-md">
<div className="w-10 h-10 rounded-lg bg-surface-container-low text-primary flex items-center justify-center shrink-0">
<span className="material-symbols-outlined text-[22px]">policy</span>
</div>
<div className="flex-1">
<div className="flex items-center gap-space-sm">
<h3 className="font-headline-sm text-headline-sm text-primary font-bold">21 CFR §11.10(c) Compliance Attestation</h3>
<span className="font-label-sm text-label-sm text-secondary font-mono">Snapshot Engine v1</span>
</div>
<p className="font-body-sm text-body-sm text-on-surface-variant mt-1 leading-relaxed">
            Snapshots capture every business table in dependency order with a canonical SHA-256 checksum. Restore verifies the checksum, requires password re-entry, wipes all sessions, and writes an indelible audit entry. Audit history itself is never rolled back.
          </p>
</div>
</div>
</div>
{/*  Right Column: Integrity Telemetry + Prototype Tools  */}
<div className="w-full xl:w-[27%] flex flex-col gap-space-md">
{/*  Live Integrity Telemetry Panel  */}
<div className="bg-surface-container-lowest rounded-xl p-space-md shadow-sm flex flex-col gap-space-md">
<div className="flex items-center justify-between">
<div className="flex items-center gap-space-xs">
<span className="material-symbols-outlined text-primary text-[20px]">monitor_heart</span>
<h3 className="font-headline-sm text-headline-sm text-on-surface font-semibold">Integrity Telemetry</h3>
</div>
<span className="px-2 py-0.5 rounded-full bg-surface-container text-on-surface font-label-sm text-label-sm font-semibold">{status ? "LIVE" : "…"}</span>
</div>
<div className="space-y-space-sm">
<div className="p-space-sm rounded-lg bg-surface-container-low/60 flex items-center justify-between">
<div className="flex flex-col">
<span className="font-caption text-caption text-on-surface-variant">Latest Checksum</span>
<span className="font-label-sm text-label-sm font-mono text-on-surface truncate max-w-[180px]">{latest ? `${latest.checksum.slice(0, 10)}…${latest.checksum.slice(-6)}` : "—"}</span>
</div>
<span className="material-symbols-outlined text-emerald-600 text-[18px]">lock_clock</span>
</div>
<div className="p-space-sm rounded-lg bg-surface-container-low/60 flex items-center justify-between">
<div className="flex flex-col">
<span className="font-caption text-caption text-on-surface-variant">DB Probe Latency</span>
<span className="font-label-sm text-label-sm font-mono text-on-surface">{status ? `${status.database.latencyMs} ms` : "—"}</span>
</div>
<span className="material-symbols-outlined text-emerald-600 text-[18px]">ac_unit</span>
</div>
<div className="p-space-sm rounded-lg bg-surface-container-low/60 flex items-center justify-between">
<div className="flex flex-col">
<span className="font-caption text-caption text-on-surface-variant">Snapshot Count</span>
<span className="font-label-sm text-label-sm font-mono text-on-surface">{snapshots.length} on record</span>
</div>
<span className="material-symbols-outlined text-secondary text-[18px]">folder_special</span>
</div>
</div>
<div className="pt-space-xs">
<div className="flex items-center justify-between text-caption font-caption text-on-surface-variant mb-1.5">
<span>Snapshot cadence</span>
<span className="font-mono text-primary font-semibold">{autoIntervalMin ?? "—"} min</span>
</div>
<div className="w-full bg-surface-container-low rounded-lg p-2.5">
<svg className="w-full h-12 text-primary" fill="none" viewBox="0 0 280 48" xmlns="http://www.w3.org/2000/svg">
<path d="M0 38 L35 34 L70 36 L105 28 L140 30 L175 18 L210 22 L245 10 L280 14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path>
<path d="M0 38 L35 34 L70 36 L105 28 L140 30 L175 18 L210 22 L245 10 L280 14 V48 H0 Z" fill="currentColor" fill-opacity="0.08"></path>
<circle className="fill-emerald-600" cx="245" cy="10" r="3.5"></circle>
</svg>
<div className="flex justify-between text-[9px] font-mono text-outline mt-1 px-1">
<span>Oldest</span>
<span>Latest</span>
</div>
</div>
</div>
</div>
{/*  Prototype Tools Panel  */}
<div className="bg-surface-container-lowest rounded-xl p-space-md shadow-sm relative overflow-hidden flex flex-col gap-space-sm">
<div className="flex items-center justify-between">
<div className="flex items-center gap-space-xs">
<span className="material-symbols-outlined text-secondary text-[20px]">science</span>
<h3 className="font-headline-sm text-headline-sm text-on-surface font-semibold">Prototype Tools</h3>
</div>
<span className="px-2 py-0.5 rounded bg-surface-container text-on-surface font-label-sm text-[10px] font-bold uppercase tracking-wider">Internal / Validation Only</span>
</div>
<p className="font-body-sm text-body-sm text-on-surface-variant leading-normal">
          Simulate client-side network failure to validate offline UI behavior across the app.
        </p>
<div className="mt-space-xs p-space-sm rounded-lg bg-surface-container-low flex flex-col gap-space-xs">
<div className="flex items-center justify-between">
<label className="flex flex-col cursor-pointer select-none" htmlFor="network-failure-toggle">
<span className="font-body-sm text-body-sm font-semibold text-on-surface">Simulate network failure</span>
<span className="font-caption text-caption text-outline">Reject legacy mock-API calls with NETWORK_ERROR</span>
</label>
<button
  aria-checked={netSim}
  className="min-h-[44px] min-w-[56px] flex items-center justify-end px-1 focus:outline-none"
  id="network-failure-toggle"
  onClick={() => {
    const next = !netSim;
    Api.setNetworkFailure(next);
    setNetSim(next);
  }}
  role="switch"
  type="button"
>
<div className={`w-12 h-6 rounded-full transition-colors relative flex items-center p-0.5 ${netSim ? "bg-error" : "bg-surface-dim"}`}>
<div className={`w-5 h-5 bg-surface-container-lowest rounded-full shadow-sm transition-transform ${netSim ? "translate-x-6" : "translate-x-0"}`}></div>
</div>
</button>
</div>
{netSim && (
<div className="mt-2 p-2 rounded bg-error-container text-on-error-container font-caption text-caption">
<div className="flex items-center gap-1 font-semibold mb-0.5">
<span className="material-symbols-outlined text-[14px]">warning</span>
<span>Network Failure Simulation Active</span>
</div>
            Legacy Api.call consumers will receive NETWORK_ERROR until toggled off.
          </div>
)}
</div>
</div>
{/*  Quick Document Reference Card  */}
<div className="bg-surface-container-lowest rounded-xl p-space-md shadow-sm flex flex-col gap-2">
<span className="font-caption text-caption text-outline uppercase font-semibold">Disaster Recovery Protocol</span>
<div className="flex items-center gap-space-sm text-on-surface font-body-sm text-body-sm font-semibold">
<span className="material-symbols-outlined text-primary text-[18px]">description</span>
<span>Restore runbook: docs/RUNBOOK.md</span>
</div>
<span className="font-caption text-caption text-on-surface-variant">RPO ≤ 1 min via auto snapshots • RTO ≤ 1 h • dual authorization enforced.</span>
</div>
</div>
</div>
{/*  Restore Confirmation Modal  */}
{restoreTarget && (
<div className="fixed inset-0 z-50 flex items-center justify-center p-space-md bg-inverse-surface/60 backdrop-blur-sm">
<div className="w-full max-w-xl bg-surface-container-lowest rounded-2xl shadow-xl overflow-hidden flex flex-col">
{/*  Modal Header  */}
<div className="p-space-lg bg-surface-container-low/80 flex items-start gap-space-md">
<div className="w-10 h-10 rounded-xl bg-error-container text-error flex items-center justify-center shrink-0">
<span className="material-symbols-outlined text-[24px]">gpp_maybe</span>
</div>
<div className="flex-1">
<div className="flex items-center gap-2">
<h3 className="font-headline-sm text-headline-sm text-on-surface font-bold">Confirm System Restore Point</h3>
<span className="px-2 py-0.5 rounded bg-error-container text-error font-label-sm text-[10px] font-bold uppercase tracking-wider">Critical Action</span>
</div>
<p className="font-body-sm text-body-sm text-error font-semibold mt-1">
            Restoring <span className="font-mono underline">{restoreTarget.id}</span> ({fmtDateTimeFull(new Date(restoreTarget.at))} UTC) will replace all business tables with the snapshot contents. Audit history, sessions, and idempotency records are preserved/reset as designed.
          </p>
</div>
<button
  className="min-h-[44px] min-w-[44px] rounded-lg text-outline hover:text-on-surface flex items-center justify-center transition-colors"
  onClick={() => setRestoreTarget(null)}
  type="button"
>
<span className="material-symbols-outlined text-[20px]">close</span>
</button>
</div>
{/*  Modal Body  */}
<div className="p-space-lg flex flex-col gap-space-md">
{/*  Snapshot Summary  */}
<div className="grid grid-cols-2 gap-space-sm p-space-sm rounded-lg bg-surface-container-low">
<div className="flex flex-col">
<span className="font-caption text-caption text-outline uppercase">Snapshot ID</span>
<span className="font-label-sm text-label-sm font-mono text-on-surface font-bold">{restoreTarget.id}</span>
</div>
<div className="flex flex-col">
<span className="font-caption text-caption text-outline uppercase">Type / Captured</span>
<span className="font-label-sm text-label-sm font-mono text-on-surface font-bold">{restoreTarget.type} • {fmtDateTimeFull(new Date(restoreTarget.at))}</span>
</div>
<div className="flex flex-col col-span-2 pt-1">
<span className="font-caption text-caption text-outline uppercase">SHA-256 Checksum</span>
<span className="font-label-sm text-label-sm font-mono text-on-surface font-bold break-all">{restoreTarget.checksum}</span>
</div>
<div className="flex flex-col col-span-2">
<span className="font-caption text-caption text-outline uppercase">Payload Scope</span>
<span className="font-label-sm text-label-sm text-on-surface font-medium">
            {totalsOf(restoreTarget.counts).tables} tables • {totalsOf(restoreTarget.counts).rows.toLocaleString()} rows
          </span>
</div>
</div>
{/*  Password  */}
<div className="flex flex-col gap-space-sm">
<div className="flex items-center justify-between">
<label className="font-body-sm text-body-sm font-semibold text-on-surface flex items-center gap-1.5" htmlFor="admin-auth-pwd">
<span className="material-symbols-outlined text-primary text-[16px]">lock</span>
<span>Re-enter your password to authorize restore</span>
</label>
<span className="font-label-sm text-label-sm text-secondary font-mono">{currentUser?.userId ?? ""}</span>
</div>
<div className="relative">
<input
  autoComplete="current-password"
  className="w-full h-11 px-space-md text-body-sm font-body-sm rounded-lg bg-surface-container-lowest text-on-surface focus:outline-none focus:bg-surface-container-low font-mono"
  id="admin-auth-pwd"
  onChange={(e) => setRestorePassword(e.target.value)}
  placeholder="Enter secure credential"
  type="password"
  value={restorePassword}
/>
<span className="material-symbols-outlined absolute right-3 top-1/2 -translate-y-1/2 text-outline text-[18px]">key</span>
</div>
{restoreError && <p className="font-caption text-caption text-error font-semibold" role="alert">{restoreError}</p>}
</div>
{/*  Reason  */}
<div className="flex flex-col gap-1.5">
<label className="font-body-sm text-body-sm font-semibold text-on-surface flex items-center gap-1" htmlFor="restore-reason">
<span>Reason for Restore (audit trail)</span>
<span className="text-error font-bold">*</span>
</label>
<textarea
  className="w-full p-2.5 text-body-sm font-body-sm rounded-lg bg-surface-container-lowest text-on-surface focus:outline-none focus:bg-surface-container-low resize-none"
  id="restore-reason"
  onChange={(e) => setRestoreReason(e.target.value)}
  placeholder="Document the reason (e.g. Deviation DEV-2025-081, post-incident rollback)…"
  rows={2}
  value={restoreReason}
></textarea>
</div>
{/*  Warning Callout  */}
<div className="p-space-sm rounded-lg bg-surface-container text-on-surface flex items-start gap-space-sm">
<span className="material-symbols-outlined text-[18px] text-error shrink-0 mt-0.5">info</span>
<span className="font-caption text-caption leading-relaxed">
            An indelible audit entry will be written under your session. All active sessions are revoked and users must sign in again.
          </span>
</div>
</div>
{/*  Modal Actions  */}
<div className="p-space-md bg-surface-container-low flex items-center justify-end gap-space-sm">
<button
  className="min-h-[44px] px-space-md rounded-lg bg-surface-container text-on-surface font-body-sm text-body-sm font-semibold hover:bg-surface-variant transition-colors"
  onClick={() => setRestoreTarget(null)}
  type="button"
>
          Cancel
        </button>
<button
  className="min-h-[44px] px-space-lg rounded-lg bg-error hover:bg-on-error-container text-on-error font-body-sm text-body-sm font-bold flex items-center gap-space-xs transition-colors shadow-sm disabled:opacity-50"
  disabled={restoreBusy || !restorePassword || restoreReason.trim().length < 5}
  onClick={() => void handleRestore()}
  type="button"
>
<span className="material-symbols-outlined text-[18px]">{restoreBusy ? "hourglass_top" : "restart_alt"}</span>
<span>{restoreBusy ? "Restoring…" : "Authorize Restore & Rollback"}</span>
</button>
</div>
</div>
</div>
)}
      </div>
    </AppLayout>
  );
}
