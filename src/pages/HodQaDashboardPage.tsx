"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import AppLayout from "@/components/layout/AppLayout";
import { useSession } from "@/services/session";
import { monitoringClient } from "@/services/monitoring-client";
import { reportsClient } from "@/services/reports-client";
import { signaturesClient, type PendingSignatureItem } from "@/services/signatures-client";
import { fmtDateTimeFull } from "@/services/format";

type ClockRow = {
  clockKey: string;
  trayId: string;
  binderId: string;
  ruleId: string;
  ruleName?: string;
  level: "OK" | "WARNING" | "EXCEEDED";
  startedAt: string;
  elapsedMs: number;
  limitMs: number;
  percent: number;
  productName?: string;
  lotNo?: string;
  batchNo?: string;
};

type MovementEventRow = {
  id: string;
  at: string;
  type: string;
  remarks: string;
  by?: string;
  actor?: { fullName?: string };
  binder?: { productName: string; lotNo: string; batchNo: string };
};

function fmtDuration(ms: number): string {
  const totalMin = Math.floor(ms / 60_000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

function todayRange(): { from: string; to: string } {
  const now = new Date();
  const from = new Date(now);
  from.setHours(0, 0, 0, 0);
  return { from: from.toISOString(), to: now.toISOString() };
}

export default function HODQADashboardPage() {
  const { currentUser } = useSession();
  const [clocks, setClocks] = useState<ClockRow[]>([]);
  const [totals, setTotals] = useState({ events: 0, exceededClocks: 0, warningClocks: 0 });
  const [coldRoomCount, setColdRoomCount] = useState<number | null>(null);
  const [eventsToday, setEventsToday] = useState<MovementEventRow[]>([]);
  const [pending, setPending] = useState<PendingSignatureItem[]>([]);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const range = todayRange();
    const [holdRes, coldRes, pendingRes] = await Promise.all([
      reportsClient.getReport<{ totals: typeof totals; clocks: ClockRow[]; events: MovementEventRow[] }>(
        "movement-hold-time",
        { from: new Date(Date.now() - 7 * 86_400_000).toISOString() },
      ),
      reportsClient.getReport<{ items?: unknown[]; rows?: unknown[] }>("cold-room-inventory"),
      signaturesClient.getPendingSignatures(),
    ]);
    if (holdRes.ok && holdRes.data) {
      setClocks(holdRes.data.clocks ?? []);
      setTotals(holdRes.data.totals ?? { events: 0, exceededClocks: 0, warningClocks: 0 });
      const todayEvents = (holdRes.data.events ?? []).filter(
        (e) => Date.parse(e.at) >= Date.parse(range.from),
      );
      setEventsToday(todayEvents.slice(0, 8));
      // Recount today's movements from the same payload
      setTotals((t) => ({ ...t, events: todayEvents.length }));
    }
    if (coldRes.ok && coldRes.data) {
      const rows = (coldRes.data as { items?: unknown[]; rows?: unknown[] }).items
        ?? (coldRes.data as { rows?: unknown[] }).rows
        ?? [];
      setColdRoomCount(rows.length);
    }
    if (pendingRes.ok && pendingRes.data) setPending(pendingRes.data.items);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const filteredClocks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [...clocks].sort((a, b) => b.percent - a.percent);
    if (!q) return sorted;
    return sorted.filter((c) =>
      [c.productName, c.lotNo, c.batchNo, c.ruleName, c.binderId]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [clocks, search]);

  const ackAlert = async (clockKey: string) => {
    if (busy) return;
    const remarks = window.prompt("Acknowledgement remarks (required):");
    if (remarks === null) return;
    if (remarks.trim().length < 3) {
      setNotice("Remarks are required to acknowledge an alert.");
      return;
    }
    setBusy(true);
    const res = await monitoringClient.acknowledgeAlert(clockKey, remarks.trim());
    setBusy(false);
    if (res.ok) {
      setNotice("Alert acknowledged and recorded in the audit chain.");
      await refresh();
    } else {
      setNotice(res.error?.message || "Acknowledgement failed.");
    }
  };

  const exceeded = clocks.filter((c) => c.level === "EXCEEDED");
  const warning = clocks.filter((c) => c.level === "WARNING");
  const lastMovement = eventsToday[0];

  return (
    <AppLayout screenCode="S05">
      <div className="flex flex-col w-full pb-margin-lg">
{/*  Page Header & Action Bar  */}
<div className="flex flex-col lg:flex-row lg:items-end justify-between gap-space-md mb-space-lg">
<div className="flex flex-col gap-space-xs">
<div className="flex items-center gap-space-xs font-label-sm text-label-sm text-on-surface-variant font-mono uppercase tracking-wider">
<span>System Oversight</span>
<span className="material-symbols-outlined text-[14px]">chevron_right</span>
<span>Batch Release</span>
<span className="material-symbols-outlined text-[14px]">chevron_right</span>
<span className="text-primary font-semibold">HOD &amp; QA Dashboard</span>
</div>
<div className="flex flex-wrap items-baseline gap-space-sm">
<h1 className="font-headline-lg text-headline-lg text-on-surface font-semibold tracking-tight">HOD / QA Dashboard</h1>
<span className="px-2 py-0.5 rounded bg-surface-container-high font-label-sm text-label-sm text-secondary font-mono">
  ROLE: {currentUser?.roles?.join("+") ?? "USER"}
</span>
</div>
<p className="font-body-md text-body-md text-on-surface-variant max-w-3xl">
        Live hold-time clocks, deviation watchlist, and the electronic signature sign-off queue — scoped to your department.
      </p>
</div>
<div className="flex flex-wrap items-center gap-space-sm">
<button
  className="min-h-[44px] px-4 py-2 rounded-lg bg-surface-container-lowest shadow-sm hover:bg-surface-container text-on-surface font-body-sm text-body-sm font-medium flex items-center gap-2 transition-colors cursor-pointer"
  onClick={() => void refresh()}
  type="button"
>
<span className="material-symbols-outlined text-[18px] text-secondary">sync</span>
<span>Refresh</span>
</button>
<Link
  className="min-h-[44px] px-4 py-2 rounded-lg bg-primary-container text-on-primary font-body-sm text-body-sm font-semibold flex items-center gap-2 shadow-sm hover:opacity-95 transition-all"
  href="#/reports"
>
<span className="material-symbols-outlined text-[18px]">picture_as_pdf</span>
<span>Reports Hub</span>
</Link>
</div>
</div>
{notice && (
<div className="mb-space-md p-space-sm rounded-lg bg-surface-container-lowest shadow-sm flex items-center gap-space-sm">
<span className="material-symbols-outlined text-secondary text-[18px]">info</span>
<span className="font-body-sm text-body-sm text-on-surface">{notice}</span>
<button className="ml-auto font-label-sm text-label-sm text-primary" onClick={() => setNotice(null)} type="button">Dismiss</button>
</div>
)}
{/*  Row of 4 KPI Metric Cards  */}
<div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-space-md mb-space-lg">
{/*  Card 1: Cold Rooms  */}
<div className="p-space-md rounded-xl bg-surface-container-lowest shadow-sm flex flex-col justify-between min-h-[120px] relative overflow-hidden">
<div className="flex items-center justify-between">
<span className="font-caption text-caption text-on-surface-variant uppercase tracking-wider font-semibold">Cold Room Lots</span>
<div className="w-7 h-7 rounded-lg bg-surface-container-low text-secondary flex items-center justify-center">
<span className="material-symbols-outlined text-[18px]">ac_unit</span>
</div>
</div>
<div className="my-space-xs flex items-baseline gap-space-sm">
<span className="font-headline-xl text-headline-xl font-bold text-on-surface font-mono">{coldRoomCount ?? "—"}</span>
<span className="px-2 py-0.5 rounded-full bg-secondary-container text-on-secondary-container font-label-sm text-label-sm font-semibold">Active</span>
</div>
<div className="font-caption text-caption text-on-surface-variant flex items-center gap-1">
<span className="material-symbols-outlined text-[14px] text-secondary">inventory_2</span>
<span>Cold-room inventory report</span>
</div>
</div>
{/*  Card 2: Hold-Time Warnings  */}
<div className="p-space-md rounded-xl bg-surface-container-lowest shadow-sm flex flex-col justify-between min-h-[120px] relative overflow-hidden">
<div className="flex items-center justify-between">
<span className="font-caption text-caption text-on-surface-variant uppercase tracking-wider font-semibold">Hold-Time Warnings</span>
<div className="w-7 h-7 rounded-lg bg-surface-container-high text-tertiary flex items-center justify-center">
<span className="material-symbols-outlined text-[18px]">hourglass_top</span>
</div>
</div>
<div className="my-space-xs flex items-baseline gap-space-sm">
<span className="font-headline-xl text-headline-xl font-bold text-on-surface font-mono">{warning.length}</span>
<span className="px-2 py-0.5 rounded-full bg-surface-container-highest text-tertiary font-label-sm text-label-sm font-semibold">Amber Alert</span>
</div>
<div className="font-caption text-caption text-on-surface-variant flex items-center gap-1">
<span className="material-symbols-outlined text-[14px] text-tertiary">warning</span>
<span>Open clocks ≥ warn threshold</span>
</div>
</div>
{/*  Card 3: Hold-Time Exceeded  */}
<div className={`p-space-md rounded-xl bg-surface-container-lowest shadow-sm flex flex-col justify-between min-h-[120px] relative overflow-hidden ${exceeded.length > 0 ? "bg-gradient-to-br from-surface-container-lowest via-surface-container-lowest to-error-container/30" : ""}`}>
<div className="flex items-center justify-between">
<span className={`font-caption text-caption uppercase tracking-wider font-bold ${exceeded.length > 0 ? "text-error" : "text-on-surface-variant"}`}>Hold-Time EXCEEDED</span>
<div className={`w-7 h-7 rounded-lg flex items-center justify-center ${exceeded.length > 0 ? "bg-error-container text-on-error-container animate-pulse" : "bg-surface-container-low text-on-surface-variant"}`}>
<span className="material-symbols-outlined text-[18px]">{exceeded.length > 0 ? "crisis_alert" : "check_circle"}</span>
</div>
</div>
<div className="my-space-xs flex items-baseline gap-space-sm">
<span className={`font-headline-xl text-headline-xl font-bold font-mono ${exceeded.length > 0 ? "text-error" : "text-on-surface"}`}>{exceeded.length}</span>
<span className={`px-2 py-0.5 rounded-full font-label-sm text-label-sm font-bold tracking-wide ${exceeded.length > 0 ? "bg-error text-on-error" : "bg-secondary-container text-on-secondary-container"}`}>
  {exceeded.length > 0 ? "QA ACTION REQ" : "CLEAR"}
</span>
</div>
<div className={`font-caption text-caption flex items-center gap-1 ${exceeded.length > 0 ? "text-error font-medium" : "text-on-surface-variant"}`}>
<span className="material-symbols-outlined text-[14px]">{exceeded.length > 0 ? "report_problem" : "verified"}</span>
<span>{exceeded.length > 0 ? "Deviation review required" : "No excursions detected"}</span>
</div>
</div>
{/*  Card 4: Movements Today  */}
<div className="p-space-md rounded-xl bg-surface-container-lowest shadow-sm flex flex-col justify-between min-h-[120px] relative overflow-hidden">
<div className="flex items-center justify-between">
<span className="font-caption text-caption text-on-surface-variant uppercase tracking-wider font-semibold">Movements Today</span>
<div className="w-7 h-7 rounded-lg bg-surface-container-low text-primary flex items-center justify-center">
<span className="material-symbols-outlined text-[18px]">swap_horiz</span>
</div>
</div>
<div className="my-space-xs flex items-baseline gap-space-sm">
<span className="font-headline-xl text-headline-xl font-bold text-on-surface font-mono">{totals.events}</span>
<span className="px-2 py-0.5 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm font-semibold">Chain Log</span>
</div>
<div className="font-caption text-caption text-on-surface-variant flex items-center gap-1">
<span className="material-symbols-outlined text-[14px] text-secondary">check_circle</span>
<span>
  {lastMovement
    ? `Last: ${lastMovement.actor?.fullName ?? lastMovement.by ?? "—"} · ${fmtDateTimeFull(new Date(lastMovement.at))}`
    : "No movements today"}
</span>
</div>
</div>
</div>
{/*  Main Asymmetric Workspace  */}
<div className="grid grid-cols-1 xl:grid-cols-12 gap-space-lg items-start">
{/*  LEFT WIDE COLUMN: Hold-Time Watchlist  */}
<div className="xl:col-span-8 flex flex-col gap-space-md">
<div className="rounded-xl bg-surface-container-lowest shadow-sm overflow-hidden flex flex-col">
{/*  Table Control Header  */}
<div className="p-space-md bg-surface-container-lowest flex flex-col md:flex-row md:items-center justify-between gap-space-sm">
<div className="flex items-center gap-space-sm">
<div className="flex flex-col">
<div className="flex items-center gap-2">
<h2 className="font-headline-sm text-headline-sm text-on-surface font-semibold">Hold-Time Watchlist</h2>
<span className="px-2 py-0.5 rounded bg-surface-container-high text-on-surface-variant font-label-sm text-label-sm font-mono font-medium">Sorted by % of limit</span>
</div>
<span className="font-caption text-caption text-on-surface-variant">Open hold clocks across active trays — WARNING/EXCEEDED only</span>
</div>
</div>
<div className="flex items-center gap-space-xs">
<div className="relative flex items-center">
<span className="material-symbols-outlined absolute left-2.5 text-[18px] text-on-surface-variant">search</span>
<input
  className="min-h-[44px] pl-9 pr-3 py-1.5 rounded-lg bg-surface-container-low text-on-surface font-body-sm text-body-sm placeholder:text-on-surface-variant focus:outline-none focus:bg-surface-container transition-colors w-52 md:w-64"
  onChange={(e) => setSearch(e.target.value)}
  placeholder="Search lot, batch, product, rule..."
  type="text"
  value={search}
/>
</div>
<button className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-surface-container-low text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors" onClick={() => void refresh()} title="Reload live data" type="button">
<span className="material-symbols-outlined text-[20px]">sync</span>
</button>
</div>
</div>
{/*  Data Table  */}
<div className="overflow-x-auto w-full">
<table className="w-full text-left border-collapse">
<thead>
<tr className="bg-surface-container-low text-on-surface-variant font-label-sm text-label-sm uppercase tracking-wider font-semibold">
<th className="py-2.5 px-3 min-w-[190px]">Product</th>
<th className="py-2.5 px-3 min-w-[110px]">Lot / Batch</th>
<th className="py-2.5 px-3 min-w-[130px]">Hold Rule</th>
<th className="py-2.5 px-3 min-w-[80px]">Elapsed</th>
<th className="py-2.5 px-3 min-w-[80px]">Limit</th>
<th className="py-2.5 px-3 min-w-[160px]">Stage Progress</th>
<th className="py-2.5 px-3 text-right min-w-[120px]">Action</th>
</tr>
</thead>
<tbody className="font-body-sm text-body-sm divide-y divide-surface-container">
{filteredClocks.length === 0 && (
<tr>
<td className="py-8 px-3 text-center text-on-surface-variant" colSpan={7}>
  {clocks.length === 0 ? "No open hold clocks at warning threshold — all lots within limits." : "No clocks match the search."}
</td>
</tr>
)}
{filteredClocks.map((clock) => {
  const exceededRow = clock.level === "EXCEEDED";
  const warnRow = clock.level === "WARNING";
  const pct = Math.min(100, Math.round(clock.percent));
  return (
<tr className={exceededRow ? "bg-error-container/20 hover:bg-error-container/30 transition-colors" : "hover:bg-surface-container-low transition-colors"} key={clock.clockKey}>
<td className="py-3 px-3">
<div className="flex flex-col">
<span className="font-semibold text-on-surface">{clock.productName ?? "Unknown product"}</span>
<span className="font-caption text-caption text-on-surface-variant">Tray {clock.trayId.slice(0, 8)}</span>
</div>
</td>
<td className="py-3 px-3 font-mono font-label-sm text-label-sm">
<div className="flex flex-col">
<span className={`font-bold ${exceededRow ? "text-error" : "text-primary"}`}>{clock.lotNo ?? "—"}</span>
<span className="text-on-surface-variant">{clock.batchNo ?? ""}</span>
</div>
</td>
<td className="py-3 px-3">
<div className="flex items-center gap-1.5 text-on-surface">
<span className={`material-symbols-outlined text-[16px] ${exceededRow ? "text-error" : warnRow ? "text-tertiary" : "text-secondary"}`}>timer</span>
<span>{clock.ruleName ?? clock.ruleId}</span>
</div>
</td>
<td className={`py-3 px-3 font-mono font-bold ${exceededRow ? "text-error" : warnRow ? "text-tertiary" : "text-on-surface"}`}>{fmtDuration(clock.elapsedMs)}</td>
<td className="py-3 px-3 font-mono text-on-surface-variant">{fmtDuration(clock.limitMs)}</td>
<td className="py-3 px-3">
<div className="flex flex-col gap-1">
<span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-label-sm text-[10px] font-bold w-fit ${exceededRow ? "bg-error text-on-error animate-pulse" : "bg-surface-container-highest text-tertiary"}`}>
<span className="material-symbols-outlined text-[12px]">{exceededRow ? "warning" : "timer"}</span>
{exceededRow ? `${Math.round(clock.percent)}% — OVER LIMIT` : `${Math.max(0, Math.round(clock.limitMs > 0 ? (clock.limitMs - clock.elapsedMs) / 60000 : 0))}m remaining (${pct}%)`}
</span>
<div className="w-full bg-surface-container-high h-1.5 rounded-full overflow-hidden">
<div className={`h-full rounded-full ${exceededRow ? "bg-error" : "bg-tertiary"}`} style={{ width: `${pct}%` }}></div>
</div>
</div>
</td>
<td className="py-3 px-3 text-right">
{exceededRow ? (
<button
  className="min-h-[44px] px-3 py-1.5 rounded bg-error text-on-error font-label-sm text-label-sm font-bold shadow-sm hover:opacity-90 inline-flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50"
  disabled={busy}
  onClick={() => void ackAlert(clock.clockKey)}
  type="button"
>
<span className="material-symbols-outlined text-[16px]">gavel</span>
<span>Acknowledge</span>
</button>
) : (
<Link
  className="min-h-[44px] min-w-[44px] px-3 py-1.5 rounded bg-surface-container hover:bg-surface-container-high text-primary font-body-sm text-body-sm font-semibold inline-flex items-center justify-center transition-colors"
  href={`#/binder/${encodeURIComponent(clock.binderId)}`}
>
                    Inspect
                  </Link>
)}
</td>
</tr>
);
})}
</tbody>
</table>
</div>
{/*  Footer Audit Note  */}
<div className="px-space-md py-2.5 bg-surface-container-low flex flex-wrap items-center justify-between gap-space-xs">
<div className="flex items-center gap-2 font-caption text-caption text-on-surface-variant">
<span className="material-symbols-outlined text-[15px] text-secondary">verified</span>
<span>Clocks derived from immutable MovementEvents · acknowledgements are audit-trailed.</span>
</div>
<span className="font-label-sm text-label-sm text-on-surface-variant font-mono">{filteredClocks.length} of {clocks.length} active</span>
</div>
</div>
{/*  Quick Regulatory Reference Box  */}
<div className="p-space-md rounded-xl bg-surface-container shadow-sm flex items-center justify-between gap-space-md">
<div className="flex items-center gap-space-sm">
<div className="w-9 h-9 rounded-lg bg-primary text-on-primary flex items-center justify-center shrink-0">
<span className="material-symbols-outlined text-[20px]">policy</span>
</div>
<div className="flex flex-col">
<span className="font-headline-sm text-body-md font-semibold text-on-surface">QA Release Deviation Trigger Notice</span>
<span className="font-caption text-caption text-on-surface-variant">Excursions above the configured limit require CAPA logging and HOD countersignature before batch progression.</span>
</div>
</div>
<Link className="min-h-[44px] px-3 py-2 rounded-lg bg-surface-container-lowest text-primary font-body-sm text-body-sm font-semibold hover:bg-surface-container-low transition-colors shrink-0" href="#/reports">
          View Reports
        </Link>
</div>
</div>
{/*  RIGHT NARROW COLUMN: Signature Queue & Recent Movements  */}
<div className="xl:col-span-4 flex flex-col gap-space-md">
{/*  Awaiting My Review  */}
<div className="rounded-xl bg-surface-container-lowest shadow-sm overflow-hidden flex flex-col">
<div className="p-space-md bg-surface-container-lowest flex items-center justify-between">
<div className="flex items-center gap-2">
<span className="material-symbols-outlined text-secondary text-[22px]">pending_actions</span>
<h3 className="font-headline-sm text-headline-sm text-on-surface font-semibold">Awaiting Sign-off</h3>
</div>
<span className={`px-2.5 py-0.5 rounded-full font-label-sm text-label-sm font-bold ${pending.length > 0 ? "bg-error-container text-on-error-container" : "bg-secondary-container text-on-secondary-container"}`}>
  {pending.length} Pending
</span>
</div>
<div className="p-space-md flex flex-col gap-space-sm pt-0">
{pending.length === 0 && (
<div className="p-3 rounded-lg bg-surface-container-low font-caption text-caption text-on-surface-variant flex items-center gap-2">
<span className="material-symbols-outlined text-[18px] text-secondary">check_circle</span>
No binders awaiting electronic signatures.
</div>
)}
{pending.slice(0, 5).map((item) => {
  const nextStep = item.route.steps.find((s) => s.required && !s.signed);
  return (
<div className={`p-3 rounded-lg flex flex-col gap-2 ${item.route.complete ? "bg-surface-container-low" : "bg-error-container/20"}`} key={item.binderId}>
<div className="flex items-center justify-between">
<span className="font-label-sm text-label-sm font-bold text-primary font-mono">{item.binderId.slice(0, 12)}</span>
<span className="px-2 py-0.5 rounded bg-surface-container-highest text-on-surface-variant font-label-sm text-[10px] font-semibold uppercase">
  {item.stageName}
</span>
</div>
<div className="flex flex-col">
<span className="font-body-md text-body-md font-semibold text-on-surface">{item.productName}</span>
<div className="flex items-center gap-2 font-label-sm text-label-sm font-mono text-on-surface-variant">
<span>Lot: <strong>{item.lotNo}</strong></span>
<span>•</span>
<span>Batch: <strong>{item.batchNo}</strong></span>
</div>
</div>
<div className="flex items-center justify-between text-on-surface-variant font-caption text-caption pt-1">
<span>Next: <strong>{nextStep ? nextStep.meaning.replace(/_/g, " ") : "—"}</strong></span>
<span>{fmtDateTimeFull(new Date(item.createdAt))}</span>
</div>
<Link
  className="min-h-[44px] w-full mt-1 px-4 py-2 rounded-lg bg-primary-container text-on-primary font-body-sm text-body-sm font-semibold flex items-center justify-center gap-2 shadow-sm hover:opacity-95 transition-all"
  href="#/electronic-signature"
>
<span className="material-symbols-outlined text-[18px]">draw</span>
<span>Review &amp; Sign</span>
</Link>
</div>
);
})}
</div>
</div>
{/*  Recent Movements Today  */}
<div className="p-space-md rounded-xl bg-surface-container-lowest shadow-sm flex flex-col gap-space-sm">
<div className="flex items-center justify-between">
<div className="flex flex-col">
<h3 className="font-headline-sm text-headline-sm text-on-surface font-semibold">Recent Movements</h3>
<span className="font-caption text-caption text-on-surface-variant">Last 24h · audit chain</span>
</div>
<span className="material-symbols-outlined text-secondary text-[20px]">swap_horiz</span>
</div>
<div className="flex flex-col gap-1.5">
{eventsToday.length === 0 && (
<span className="font-caption text-caption text-on-surface-variant">No movements recorded today.</span>
)}
{eventsToday.map((event) => (
<div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-surface-container-low/60" key={event.id}>
<div className="flex flex-col min-w-0">
<span className="font-body-sm text-body-sm font-semibold text-on-surface truncate">
  {event.binder?.productName ?? event.type.replace(/_/g, " ")}
</span>
<span className="font-caption text-caption text-on-surface-variant truncate">
  {event.actor?.fullName ?? event.by ?? "—"} · {event.type.replace(/_/g, " ")}
</span>
</div>
<span className="font-label-sm text-[10px] font-mono text-on-surface-variant whitespace-nowrap">
  {fmtDateTimeFull(new Date(event.at))}
</span>
</div>
))}
</div>
</div>
</div>
</div>
      </div>
    </AppLayout>
  );
}
