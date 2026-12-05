"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import AppLayout from "@/components/layout/AppLayout";
import ProductMovementConsole from "@/components/movements/ProductMovementConsole";
import { Binder, WorkflowStage } from "@/domain/types";
import { bindersClient } from "@/services/binders-client";
import { configClient } from "@/services/config-client";
import { reportsClient } from "@/services/reports-client";
import { fmtDateTimeFull } from "@/services/format";
import { Storage } from "@/services/storage";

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
  actor?: { fullName?: string } | null;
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

export default function InitiatorDashboardPage() {
  const [binders, setBinders] = useState<Binder[]>([]);
  const [stages, setStages] = useState<WorkflowStage[]>([]);
  const [loadingBinders, setLoadingBinders] = useState(true);
  const [binderError, setBinderError] = useState("");
  const [clocks, setClocks] = useState<ClockRow[]>([]);
  const [clockTotals, setClockTotals] = useState({ events: 0, exceededClocks: 0, warningClocks: 0 });
  const [coldRoomCount, setColdRoomCount] = useState<number | null>(null);
  const [eventsToday, setEventsToday] = useState<MovementEventRow[]>([]);
  const [watchlistQuery, setWatchlistQuery] = useState("");
  const [monitoringLoaded, setMonitoringLoaded] = useState(false);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const stageMap = useMemo(() => new Map(stages.map((stage) => [stage.id, stage.name])), [stages]);
  const recentBinders = useMemo(
    () => [...binders]
      .sort((left, right) => Date.parse(right.updatedAt || right.createdAt) - Date.parse(left.updatedAt || left.createdAt))
      .slice(0, 8),
    [binders]
  );

  const filteredClocks = useMemo(() => {
    const sorted = [...clocks].sort((a, b) => b.percent - a.percent);
    const q = watchlistQuery.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter((c) =>
      [c.productName, c.lotNo, c.batchNo, c.ruleName, c.binderId]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [clocks, watchlistQuery]);

  const stageDistribution = useMemo(() => {
    const counts = new Map<string, number>();
    for (const binder of binders) {
      const name = stageMap.get(binder.stageId) ?? "Unknown stage";
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [binders, stageMap]);

  const movementMix = useMemo(() => {
    const counts = new Map<string, number>();
    for (const event of eventsToday) counts.set(event.type, (counts.get(event.type) ?? 0) + 1);
    return Array.from(counts.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [eventsToday]);

  const lastMovement = eventsToday[0];
  const lastMovementLabel = lastMovement
    ? `Last: ${fmtDateTimeFull(new Date(lastMovement.at))}`
    : "No movements yet today";
  const lastMovementActor = lastMovement?.actor?.fullName ?? lastMovement?.by ?? "—";

  useEffect(() => {
    let active = true;
    const refresh = async (initial = false) => {
      try {
        const [bindersResponse, stagesResponse] = await Promise.all([
          bindersClient.getBinders(),
          configClient.getWorkflowStages(),
        ]);
        if (!active) return;
        if (!bindersResponse.ok || !bindersResponse.data) {
          setBinderError(bindersResponse.error?.message || "Could not load batch records.");
          return;
        }
        if (!stagesResponse.ok || !stagesResponse.data) {
          setBinderError(stagesResponse.error?.message || "Could not load workflow stages.");
          return;
        }
        setBinders(bindersResponse.data);
        setStages(stagesResponse.data.stages);
        setBinderError("");

        const range = todayRange();
        const [holdRes, coldRes] = await Promise.all([
          reportsClient.getReport<{ totals: typeof clockTotals; clocks: ClockRow[]; events: MovementEventRow[] }>(
            "movement-hold-time",
            { from: new Date(Date.now() - 7 * 86_400_000).toISOString() },
          ),
          reportsClient.getReport<{ items?: unknown[]; rows?: unknown[] }>("cold-room-inventory"),
        ]);
        if (holdRes.ok && holdRes.data) {
          setClocks(holdRes.data.clocks ?? []);
          setClockTotals(holdRes.data.totals ?? { events: 0, exceededClocks: 0, warningClocks: 0 });
          const todayEvents = (holdRes.data.events ?? [])
            .filter((e) => Date.parse(e.at) >= Date.parse(range.from))
            .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
          setEventsToday(todayEvents.slice(0, 12));
        }
        if (coldRes.ok && coldRes.data) {
          const rows = (coldRes.data as { items?: unknown[] }).items
            ?? (coldRes.data as { rows?: unknown[] }).rows
            ?? [];
          setColdRoomCount(rows.length);
        }
        setMonitoringLoaded(true);
        setLastRefresh(new Date());
      } catch (loadError) {
        console.error("Could not load dashboard batch records:", loadError);
        if (active) setBinderError("Could not load batch records. Please refresh the dashboard.");
      } finally {
        if (active && initial) setLoadingBinders(false);
      }
    };

    void refresh(true);
    const unsubscribe = Storage.subscribe((key) => {
      if (key === "binders") void refresh();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [refreshTick]);

  return (
    <AppLayout screenCode="S05">
      <div className="flex flex-col w-full pb-12">
{/*  Top Section / Breadcrumb & Header  */}
<div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 py-4 mb-2">
<div className="flex flex-col gap-1">
<nav className="flex items-center gap-1.5 font-label-sm text-label-sm text-on-surface-variant font-mono">
<span className="hover:text-primary cursor-pointer transition-colors">HOME</span>
<span className="text-outline-variant">/</span>
<span className="hover:text-primary cursor-pointer transition-colors">PACKING LINE 04</span>
<span className="text-outline-variant">/</span>
<span className="text-primary font-semibold">INITIATOR WORKSTATION</span>
</nav>
<div className="flex items-baseline gap-3 mt-1">
<h1 className="font-headline-lg text-headline-lg text-on-surface font-semibold tracking-tight">S05 Initiator Dashboard</h1>
<span className="px-2 py-0.5 rounded bg-primary-fixed text-on-primary-fixed font-label-sm text-label-sm uppercase tracking-wider font-semibold">Live Mode</span>
</div>
<p className="font-body-sm text-body-sm text-on-surface-variant max-w-2xl">
        Real-time lot tracking, cleanroom movement execution, and stage hold-time compliance monitoring under 21 CFR Part 11 protocols.
      </p>
</div>
{/*  Quick Action Buttons (Min 44px Touch Targets)  */}
<div className="flex flex-wrap items-center gap-2.5">
<Link href="/binders/new" className="min-h-[44px] px-3.5 py-2 rounded-lg bg-surface-container-lowest hover:bg-surface-container border border-outline-variant/60 text-primary font-headline-sm text-body-md font-semibold transition flex items-center gap-2 shadow-sm focus:outline-none focus:ring-2 focus:ring-primary">
<span className="material-symbols-outlined text-[18px]">add</span>
<span>New Binder</span>
</Link>
<button className="min-h-[44px] px-3.5 py-2 rounded-lg bg-surface-container-lowest hover:bg-surface-container border border-outline-variant/60 text-secondary font-headline-sm text-body-md font-semibold transition flex items-center gap-2 shadow-sm focus:outline-none focus:ring-2 focus:ring-secondary" type="button">
<span className="material-symbols-outlined text-[18px]">ac_unit</span>
<span>Load into Cold Room</span>
</button>
<button className="min-h-[44px] px-4 py-2 rounded-lg bg-primary-container hover:bg-primary text-on-primary font-headline-sm text-body-md font-semibold transition flex items-center gap-2 shadow-sm focus:outline-none focus:ring-2 focus:ring-primary-container focus:ring-offset-2" type="button">
<span className="material-symbols-outlined text-[18px]">output</span>
<span>Unload Cold Room</span>
</button>
</div>
</div>
<section className="mb-5 overflow-hidden rounded-xl border border-outline-variant/50 bg-surface-container-lowest shadow-sm">
  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-outline-variant/40 bg-surface-container-low/30 p-4">
    <div>
      <h2 className="font-headline-sm text-headline-sm font-semibold text-on-surface">Recently updated batches</h2>
      <p className="mt-1 text-xs text-on-surface-variant">Select a product, lot, or batch number to open its live report.</p>
    </div>
    <div className="flex items-center gap-2">
      <Link href="/binders" className="inline-flex min-h-10 items-center rounded-lg border border-outline-variant px-3 text-sm font-semibold text-on-surface-variant hover:bg-surface-container">
        All binders
      </Link>
      <Link href="/binders/new" className="inline-flex min-h-10 items-center gap-1 rounded-lg bg-primary-container px-3 text-sm font-semibold text-on-primary">
        <span className="material-symbols-outlined text-[18px]">add</span>
        Create binder
      </Link>
    </div>
  </div>
  {binderError && (
    <p role="alert" className="m-4 rounded-lg bg-error-container/40 p-3 text-sm text-on-error-container">{binderError}</p>
  )}
  {loadingBinders ? (
    <p className="p-4 text-sm text-on-surface-variant">Loading batch records…</p>
  ) : recentBinders.length === 0 ? (
    <div className="p-5 text-sm text-on-surface-variant">
      No batches have been created yet. Use “Create binder” to start a new batch record.
    </div>
  ) : (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse text-left">
        <thead className="bg-surface-container-low text-[11px] uppercase tracking-wide text-on-surface-variant">
          <tr>
            <th className="px-4 py-2.5 font-semibold">Product</th>
            <th className="px-4 py-2.5 font-semibold">Lot number</th>
            <th className="px-4 py-2.5 font-semibold">Batch number</th>
            <th className="px-4 py-2.5 font-semibold">Current phase</th>
            <th className="px-4 py-2.5 font-semibold">Last updated</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-outline-variant/30 text-sm">
          {recentBinders.map((binder) => {
            const reportHref = `/reports/batch-print?binder=${encodeURIComponent(binder.id)}`;
            return (
              <tr key={binder.id} className="hover:bg-surface-container-low/60">
                <td className="px-4 py-3 font-semibold">
                  <Link href={reportHref} className="text-primary hover:underline">
                    {binder.productName}
                    {binder.strength ? <span className="ml-1 font-normal text-on-surface-variant">{binder.strength}</span> : null}
                  </Link>
                </td>
                <td className="px-4 py-3 font-mono">
                  <Link href={reportHref} className="text-primary hover:underline">{binder.lotNo}</Link>
                </td>
                <td className="px-4 py-3 font-mono">
                  <Link href={reportHref} className="text-primary hover:underline">{binder.batchNo}</Link>
                </td>
                <td className="px-4 py-3 text-on-surface-variant">{binder.stageSummary || stageMap.get(binder.stageId) || binder.stageId}</td>
                <td className="px-4 py-3 text-xs text-on-surface-variant">{new Date(binder.updatedAt || binder.createdAt).toLocaleString()}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  )}
</section>
<ProductMovementConsole />
{/*  4 KPI Metric Cards  */}
<section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
{/*  KPI 1  */}
<div className="bg-surface-container-lowest border border-outline-variant/50 rounded-xl p-4 flex flex-col justify-between shadow-sm relative overflow-hidden group hover:border-primary/40 transition-colors">
<div className="flex items-start justify-between">
<div>
<span className="font-caption text-caption uppercase tracking-wider text-on-surface-variant font-bold">Products in Cold Rooms</span>
<div className="flex items-baseline gap-2 mt-1">
<span className="font-headline-xl text-headline-xl font-bold text-on-surface">{coldRoomCount ?? "—"}</span>
<span className="font-label-sm text-label-sm font-semibold text-secondary font-mono">ITEMS</span>
</div>
</div>
<div className="w-10 h-10 rounded-lg bg-secondary-fixed/50 flex items-center justify-center text-primary">
<span className="material-symbols-outlined text-[22px]">ac_unit</span>
</div>
</div>
<div className="mt-3 pt-3 border-t border-surface-container-high/60 flex items-center justify-between text-on-surface-variant font-body-sm text-body-sm">
<span className="flex items-center gap-1">
<span className="w-1.5 h-1.5 rounded-full bg-secondary"></span>
          Live cold-room inventory
        </span>
<span className="font-mono text-label-sm font-medium">{monitoringLoaded ? "Synced" : "Loading…"}</span>
</div>
</div>
{/*  KPI 2  */}
<div className={`bg-surface-container-lowest rounded-xl p-4 flex flex-col justify-between shadow-sm relative overflow-hidden group transition-colors ${clockTotals.warningClocks > 0 ? "border-amber-300/80 hover:border-amber-400" : "border-outline-variant/50 hover:border-primary/40"}`}>
<div className="flex items-start justify-between">
<div>
<span className={`font-caption text-caption uppercase tracking-wider font-bold ${clockTotals.warningClocks > 0 ? "text-amber-900" : "text-on-surface-variant"}`}>Hold-Time Warnings</span>
<div className="flex items-baseline gap-2 mt-1">
<span className={`font-headline-xl text-headline-xl font-bold ${clockTotals.warningClocks > 0 ? "text-amber-700" : "text-on-surface"}`}>{clockTotals.warningClocks}</span>
{clockTotals.warningClocks > 0 && (
<span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-label-sm text-[10px] font-bold uppercase tracking-wider">Amber Alert</span>
)}
</div>
</div>
<div className={`w-10 h-10 rounded-lg flex items-center justify-center ${clockTotals.warningClocks > 0 ? "bg-amber-50 text-amber-600 border border-amber-200" : "bg-surface-container text-outline"}`}>
<span className="material-symbols-outlined text-[22px]">hourglass_top</span>
</div>
</div>
<div className={`mt-3 pt-3 border-t flex items-center justify-between font-body-sm text-body-sm ${clockTotals.warningClocks > 0 ? "border-amber-100 text-amber-800" : "border-surface-container-high/60 text-on-surface-variant"}`}>
<span className="flex items-center gap-1 font-medium">
<span className={`w-1.5 h-1.5 rounded-full ${clockTotals.warningClocks > 0 ? "bg-amber-500" : "bg-outline"}`}></span>
          {clockTotals.warningClocks > 0 ? "≥80% stage window utilized" : "All within limits"}
        </span>
<span className="font-mono text-label-sm font-semibold">{clockTotals.warningClocks > 0 ? "Review" : "OK"}</span>
</div>
</div>
{/*  KPI 3  */}
<div className={`bg-surface-container-lowest rounded-xl p-4 flex flex-col justify-between shadow-sm relative overflow-hidden group transition-colors ${clockTotals.exceededClocks > 0 ? "border-error/50 hover:border-error ring-1 ring-error/20" : "border-outline-variant/50 hover:border-primary/40"}`}>
<div className="flex items-start justify-between">
<div>
<span className={`font-caption text-caption uppercase tracking-wider font-bold ${clockTotals.exceededClocks > 0 ? "text-error" : "text-on-surface-variant"}`}>Hold-Time EXCEEDED</span>
<div className="flex items-baseline gap-2 mt-1">
<span className={`font-headline-xl text-headline-xl font-bold ${clockTotals.exceededClocks > 0 ? "text-error" : "text-on-surface"}`}>{clockTotals.exceededClocks}</span>
{clockTotals.exceededClocks > 0 && (
<span className="px-2 py-0.5 rounded bg-error-container text-on-error-container font-label-sm text-[10px] font-bold uppercase tracking-wider flex items-center gap-1">
<span className="w-1.5 h-1.5 rounded-full bg-error animate-ping"></span>
              Critical
            </span>
)}
</div>
</div>
<div className={`w-10 h-10 rounded-lg flex items-center justify-center ${clockTotals.exceededClocks > 0 ? "bg-error-container/50 text-error border border-error/30 animate-pulse" : "bg-surface-container text-outline"}`}>
<span className="material-symbols-outlined text-[22px]">error</span>
</div>
</div>
<div className={`mt-3 pt-3 border-t flex items-center justify-between font-body-sm text-body-sm ${clockTotals.exceededClocks > 0 ? "border-error/15 text-on-error-container" : "border-surface-container-high/60 text-on-surface-variant"}`}>
<span className="truncate font-medium">{clockTotals.exceededClocks > 0 ? "Deviation requires QA review" : "No exceedances"}</span>
<span className={`font-label-sm text-label-sm font-semibold shrink-0 ${clockTotals.exceededClocks > 0 ? "text-error" : "text-on-surface-variant"}`}>{clockTotals.exceededClocks > 0 ? "QA Notified" : "Clear"}</span>
</div>
</div>
{/*  KPI 4  */}
<div className="bg-surface-container-lowest border border-outline-variant/50 rounded-xl p-4 flex flex-col justify-between shadow-sm relative overflow-hidden group hover:border-primary/40 transition-colors">
<div className="flex items-start justify-between">
<div>
<span className="font-caption text-caption uppercase tracking-wider text-on-surface-variant font-bold">Movements Today</span>
<div className="flex items-baseline gap-2 mt-1">
<span className="font-headline-xl text-headline-xl font-bold text-on-surface">{eventsToday.length}</span>
<span className="font-label-sm text-label-sm text-emerald-700 font-semibold font-mono flex items-center gap-0.5">
<span className="material-symbols-outlined text-[14px]">arrow_upward</span>Audit chained
            </span>
</div>
</div>
<div className="w-10 h-10 rounded-lg bg-surface-container flex items-center justify-center text-tertiary">
<span className="material-symbols-outlined text-[22px]">swap_horiz</span>
</div>
</div>
<div className="mt-3 pt-3 border-t border-surface-container-high/60 flex items-center justify-between text-on-surface-variant font-body-sm text-body-sm">
<span className="truncate">{lastMovementLabel}</span>
<span className="font-mono text-label-sm text-primary font-semibold">{lastMovementActor}</span>
</div>
</div>
</section>
{/*  Main Split Layout (Wide 8-cols + Narrow 4-cols)  */}
<div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
{/*  LEFT COLUMN: Hold-Time Watchlist (8 cols)  */}
<section className="xl:col-span-8 flex flex-col gap-4">
<div className="bg-surface-container-lowest border border-outline-variant/50 rounded-xl shadow-sm overflow-hidden flex flex-col">
{/*  Card Header with Controls  */}
<div className="p-4 border-b border-outline-variant/40 flex flex-col md:flex-row md:items-center justify-between gap-3 bg-surface-container-low/30">
<div className="flex items-center gap-2.5">
<div className="w-2.5 h-2.5 rounded-full bg-error"></div>
<div>
<div className="flex items-center gap-2">
<h2 className="font-headline-sm text-headline-sm text-on-surface font-semibold">Hold-time Watchlist</h2>
<span className="px-2 py-0.5 rounded bg-surface-container-high border border-outline-variant/60 font-label-sm text-[11px] text-on-surface-variant font-mono">
                  Sorted by least time remaining
                </span>
</div>
<p className="font-caption text-caption text-on-surface-variant mt-0.5">Automated countdown clocks under validated Master Batch Records</p>
</div>
</div>
<div className="flex items-center gap-2">
<div className="relative">
<span className="material-symbols-outlined text-[18px] text-on-surface-variant absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none">search</span>
<input className="min-h-[36px] pl-8 pr-3 bg-surface-container-lowest border border-outline-variant/60 rounded-md text-on-surface font-body-sm text-body-sm focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary w-44 lg:w-56" placeholder="Filter watchlist..." type="text" value={watchlistQuery} onChange={(e) => setWatchlistQuery(e.target.value)}/>
</div>
<button className="min-h-[36px] min-w-[36px] rounded-md border border-outline-variant/60 hover:bg-surface-container flex items-center justify-center text-on-surface-variant transition-colors" title="Export Watchlist CSV">
<span className="material-symbols-outlined text-[18px]">download</span>
</button>
<button className="min-h-[36px] min-w-[36px] rounded-md border border-outline-variant/60 hover:bg-surface-container flex items-center justify-center text-on-surface-variant transition-colors" title="Refresh Timers" onClick={() => setRefreshTick((t) => t + 1)}>
<span className="material-symbols-outlined text-[18px]">refresh</span>
</button>
</div>
</div>
{/*  Table Container  */}
<div className="overflow-x-auto w-full">
<table className="w-full text-left border-collapse">
<thead>
<tr className="border-b border-outline-variant/40 bg-surface-container-low font-caption text-caption uppercase tracking-wider text-on-surface-variant font-semibold select-none">
<th className="py-2.5 px-3 min-w-[190px]">Product</th>
<th className="py-2.5 px-2.5 min-w-[100px]">Lot / Batch</th>
<th className="py-2.5 px-3 min-w-[160px]">Current Location</th>
<th className="py-2.5 px-2.5 min-w-[130px]">Stage / Rule</th>
<th className="py-2.5 px-2.5 min-w-[80px]">Elapsed</th>
<th className="py-2.5 px-3 min-w-[170px]">Hold-Time Compliance</th>
<th className="py-2.5 px-3 text-right min-w-[110px]">Action</th>
</tr>
</thead>
<tbody className="divide-y divide-outline-variant/30 font-body-sm text-body-sm">
{filteredClocks.length === 0 && (
<tr>
<td className="py-8 px-3 text-center text-on-surface-variant" colSpan={7}>
{clocks.length === 0
? "No active hold clocks — every batch is within its stage window."
: "No clocks match the current filter."}
</td>
</tr>
)}
{filteredClocks.map((clock) => {
const exceeded = clock.level === "EXCEEDED";
const warning = clock.level === "WARNING";
const rowClass = exceeded
? "bg-red-50/50 hover:bg-red-50 border-l-4 border-l-error"
: warning
? "hover:bg-amber-50/40 border-l-4 border-l-amber-500"
: "hover:bg-surface-container/60 border-l-4 border-l-transparent";
const accent = exceeded ? "text-error" : warning ? "text-amber-700" : "text-on-surface";
const barColor = exceeded ? "bg-error" : warning ? "bg-amber-500" : "bg-emerald-500";
const trackColor = exceeded ? "bg-error-container" : warning ? "bg-amber-100" : "bg-emerald-50";
const pct = Math.min(100, Math.max(0, clock.percent));
return (
<tr className={`${rowClass} transition-colors`} key={clock.clockKey}>
<td className="py-3 px-3">
<div className="flex items-center gap-2">
<span className={`material-symbols-outlined text-[18px] shrink-0 ${exceeded ? "text-error" : warning ? "text-amber-600" : "text-outline"}`}>inventory_2</span>
<div className="min-w-0">
<span className="font-semibold text-on-surface block leading-tight truncate">{clock.productName ?? clock.binderId}</span>
<span className="font-caption text-caption text-on-surface-variant font-mono">{clock.ruleName ?? "Hold rule"}</span>
</div>
</div>
</td>
<td className="py-3 px-2.5">
<div className="flex flex-col font-mono text-label-sm">
<span className="font-semibold text-primary">{clock.lotNo ?? "—"}</span>
<span className="text-on-surface-variant">{clock.batchNo ?? ""}</span>
</div>
</td>
<td className="py-3 px-3">
<div className="flex items-center gap-1.5 font-mono text-label-sm text-on-surface">
<span className="material-symbols-outlined text-[16px] text-on-surface-variant">pallet</span>
<span className="truncate">Tray {clock.trayId.split("-").pop()}</span>
</div>
</td>
<td className="py-3 px-2.5">
<span className="inline-flex items-center px-2 py-0.5 rounded bg-surface-container font-caption text-caption text-on-surface-variant font-medium">
{clock.ruleName ?? "Hold window"}
</span>
</td>
<td className={`py-3 px-2.5 font-mono font-bold ${accent}`}>
{fmtDuration(clock.elapsedMs)}
<span className="block font-caption text-[10px] text-on-surface-variant font-normal">Limit: {fmtDuration(clock.limitMs)}</span>
</td>
<td className="py-3 px-3">
<div className="flex flex-col gap-1 w-full max-w-[160px]">
<div className={`flex items-center justify-between text-caption font-bold font-mono ${accent}`}>
<span>{exceeded ? `+${fmtDuration(clock.elapsedMs - clock.limitMs)} OVER` : `${Math.max(0, Math.round(100 - pct))}% left`}</span>
<span>{Math.round(pct)}%</span>
</div>
<div className={`w-full h-2 rounded-full overflow-hidden ${trackColor}`}>
<div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }}></div>
</div>
<span className={`font-caption text-[10px] font-semibold uppercase tracking-wider flex items-center gap-0.5 ${exceeded ? "text-error" : warning ? "text-amber-800" : "text-emerald-700"}`}>
<span className="material-symbols-outlined text-[12px]">{exceeded ? "warning" : warning ? "schedule" : "check_circle"}</span>
{exceeded ? "Hold-time exceeded" : warning ? "Approaching limit" : "Within limit"}
</span>
</div>
</td>
<td className="py-3 px-3 text-right">
<Link
className={`min-h-[44px] px-3 py-1.5 rounded-md font-headline-sm text-body-sm font-semibold transition inline-flex items-center gap-1 shadow-sm ${exceeded ? "bg-error text-on-error hover:bg-error/90" : "border border-outline-variant/60 hover:bg-surface-container text-primary"}`}
href={`/binders/${clock.binderId}`}
>
<span>{exceeded ? "Open Batch" : "View"}</span>
<span className="material-symbols-outlined text-[16px]">chevron_right</span>
</Link>
</td>
</tr>
);
})}
</tbody>
</table>
</div>
<div className="p-3 bg-surface-container-low/50 border-t border-outline-variant/40 flex flex-col sm:flex-row items-center justify-between gap-2 text-on-surface-variant font-caption text-caption">
<div className="flex items-center gap-3">
<span>Showing <strong className="text-on-surface">{filteredClocks.length} of {clocks.length} active hold clocks</strong></span>
{clockTotals.exceededClocks > 0 && (
<>
<span className="hidden sm:inline">•</span>
<span className="text-error font-medium flex items-center gap-1">
<span className="w-1.5 h-1.5 rounded-full bg-error"></span>
{clockTotals.exceededClocks} exceeded — QA review required
</span>
</>
)}
</div>
<div className="flex items-center gap-2">
<span className="font-mono">{lastRefresh ? `Updated ${lastRefresh.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}` : ""}</span>
<Link className="min-h-[32px] px-2 py-1 rounded bg-surface-container-lowest border border-outline-variant/50 text-primary font-medium hover:bg-surface-container transition-colors inline-flex items-center" href="/reports">
              View Report
            </Link>
</div>
</div>
</div>
{/*  Active Batches by Workflow Stage  */}
<div className="bg-surface-container-lowest border border-outline-variant/50 rounded-xl p-4 shadow-sm">
<div className="flex items-center justify-between mb-3">
<div className="flex items-center gap-2">
<span className="material-symbols-outlined text-primary text-[20px]">linear_scale</span>
<span className="font-headline-sm text-body-md font-semibold text-on-surface">Active Batches by Stage</span>
</div>
<span className="font-label-sm text-label-sm text-on-surface-variant font-mono">{binders.length} batches tracked</span>
</div>
{stageDistribution.length === 0 ? (
<p className="font-body-sm text-body-sm text-on-surface-variant py-4 text-center">No active batches.</p>
) : (
<div className="flex flex-col gap-2">
{stageDistribution.map(({ name, count }) => (
<div className="flex items-center justify-between gap-3" key={name}>
<span className="font-body-sm text-body-sm text-on-surface-variant truncate">{name}</span>
<span className="font-label-sm font-mono font-semibold text-primary shrink-0">{count}</span>
</div>
))}
</div>
)}
</div>
</section>
{/*  RIGHT COLUMN: Recent Movements & Cleanroom Telemetry (4 cols)  */}
<section className="xl:col-span-4 flex flex-col gap-4">
{/*  Movement Mix Today  */}
<div className="bg-surface-container-lowest border border-outline-variant/50 rounded-xl p-4 shadow-sm">
<div className="flex items-center justify-between pb-3 border-b border-surface-container-high">
<div className="flex items-center gap-2">
<span className="material-symbols-outlined text-secondary text-[20px]">query_stats</span>
<div>
<span className="font-headline-sm text-body-md font-semibold text-on-surface">Movement Mix</span>
<span className="block font-caption text-caption text-on-surface-variant">Today's recorded events</span>
</div>
</div>
<span className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-label-sm text-[11px] font-semibold border border-emerald-200">
            LIVE
          </span>
</div>
{movementMix.length === 0 ? (
<p className="font-body-sm text-body-sm text-on-surface-variant py-4 text-center">No movements recorded yet today.</p>
) : (
<div className="flex flex-col gap-2.5 pt-3">
{movementMix.map(({ type, count }) => (
<div className="flex flex-col gap-1" key={type}>
<div className="flex items-center justify-between text-caption">
<span className="font-medium text-on-surface-variant">{type.replace(/_/g, " ")}</span>
<span className="font-mono font-semibold text-on-surface">{count}</span>
</div>
<div className="w-full h-1.5 rounded-full bg-surface-container overflow-hidden">
<div className="h-full rounded-full bg-secondary" style={{ width: `${(count / movementMix[0].count) * 100}%` }}></div>
</div>
</div>
))}
</div>
)}
</div>
{/*  Recent Movements Activity Feed  */}
<div className="bg-surface-container-lowest border border-outline-variant/50 rounded-xl shadow-sm overflow-hidden flex flex-col">
<div className="p-4 border-b border-outline-variant/40 flex items-center justify-between bg-surface-container-low/30">
<div className="flex items-center gap-2">
<span className="material-symbols-outlined text-primary text-[20px]">history</span>
<div>
<h2 className="font-headline-sm text-body-md font-semibold text-on-surface">Recent Movements (Today)</h2>
<span className="font-caption text-caption text-on-surface-variant">Validated chain-of-custody audit feed</span>
</div>
</div>
<span className="font-label-sm text-label-sm font-mono text-primary font-bold">{eventsToday.length} Today</span>
</div>
{/*  Activity Timeline  */}
<div className="p-4 flex flex-col gap-3.5 max-h-[580px] overflow-y-auto">
{eventsToday.length === 0 && (
<div className="flex items-start gap-3">
<div className="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-outline shrink-0 mt-0.5">
<span className="material-symbols-outlined text-[16px]">inbox</span>
</div>
<p className="font-body-sm text-body-sm text-on-surface-variant py-2">No movements recorded yet today.</p>
</div>
)}
{eventsToday.map((event) => {
const actorName = event.actor?.fullName ?? event.by ?? "System";
const productLabel = event.binder?.productName ?? event.type.replace(/_/g, " ");
const batchLabel = event.binder?.batchNo ? `Batch ${event.binder.batchNo}` : "";
return (
<div className="flex items-start gap-3 relative pb-3.5 border-b border-surface-container-high/60 last:border-0 last:pb-0" key={event.id}>
<div className="w-8 h-8 rounded-full bg-secondary-container/50 border border-secondary/30 flex items-center justify-center text-primary shrink-0 mt-0.5">
<span className="material-symbols-outlined text-[16px]">sync_alt</span>
</div>
<div className="flex flex-col flex-1 min-w-0">
<div className="flex items-center justify-between gap-1">
<span className="font-label-sm text-[11px] font-mono text-primary font-bold">{fmtDateTimeFull(new Date(event.at))}</span>
<span className="px-1.5 py-0.2 rounded bg-surface-container text-on-surface-variant font-mono text-[10px]">{event.type.replace(/_/g, " ")}</span>
</div>
<p className="font-body-sm text-body-sm text-on-surface mt-0.5 leading-snug truncate">
{event.remarks || productLabel}
</p>
<div className="flex items-center justify-between gap-2 mt-1 font-caption text-caption text-on-surface-variant">
<span className="truncate">{actorName}{actorName !== "System" ? " (Operator)" : ""}</span>
{batchLabel && <span className="font-mono text-primary font-medium shrink-0">{batchLabel}</span>}
</div>
</div>
</div>
);
})}
</div>
<div className="p-3 bg-surface-container-low/50 border-t border-outline-variant/40 flex items-center justify-between">
<a className="min-h-[44px] w-full flex items-center justify-center gap-1.5 text-primary hover:text-primary-container font-headline-sm text-body-sm font-semibold transition-colors" href="/reports">
<span>View Complete 21 CFR Part 11 Audit Trail</span>
<span className="material-symbols-outlined text-[16px]">arrow_forward</span>
</a>
</div>
</div>
</section>
</div>
</div>

    </AppLayout>
  );
}
