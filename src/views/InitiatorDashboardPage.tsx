"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import AppLayout from "@/components/layout/AppLayout";
import ProductMovementConsole from "@/components/movements/ProductMovementConsole";
import { WorkflowStage } from "@/domain/types";
import { configClient } from "@/services/config-client";
import { dashboardClient, DashboardSummary } from "@/services/dashboard-client";
import { reportsClient } from "@/services/reports-client";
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

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** HH:MM:SS — hours may exceed 24 for long excursions. */
function fmtHms(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}

function fmtClockTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

function fmtAgo(iso: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

const STAGE_KIND_STYLE: Record<string, { chip: string; label: string }> = {
  START: { chip: "bg-sky-50 text-sky-800 border-sky-200", label: "Start" },
  PROCESS: { chip: "bg-violet-50 text-violet-800 border-violet-200", label: "Process" },
  STORAGE: { chip: "bg-cyan-50 text-cyan-800 border-cyan-200", label: "Storage" },
  END: { chip: "bg-emerald-50 text-emerald-800 border-emerald-200", label: "End" },
  CORRIDOR: { chip: "bg-teal-50 text-teal-800 border-teal-300 border-dashed", label: "Transit" },
};

const EVENT_TYPE_STYLE: Record<string, string> = {
  UNLOAD: "bg-amber-100 text-amber-900 border-amber-300",
  LOAD: "bg-cyan-100 text-cyan-900 border-cyan-300",
  STAGE_ENTER: "bg-sky-100 text-sky-900 border-sky-300",
  STAGE_EXIT: "bg-slate-100 text-slate-700 border-slate-300",
};

export default function InitiatorDashboardPage() {
  const [stages, setStages] = useState<WorkflowStage[]>([]);
  const [occupancy, setOccupancy] = useState<Record<string, number>>({});
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [clocks, setClocks] = useState<ClockRow[]>([]);
  const [clockTotals, setClockTotals] = useState({ events: 0, exceededClocks: 0, warningClocks: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  // One-second tick powers every live timer on the board (excursion durations,
  // hold-clock bars) without refetching.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const fetchedAt = lastRefresh?.getTime() ?? now;

  const attentionClocks = useMemo(
    () =>
      [...clocks]
        .filter((clock) => clock.level !== "OK")
        .sort((a, b) => b.percent - a.percent)
        .slice(0, 8),
    [clocks],
  );

  const openExcursions = summary?.openExcursions ?? [];
  const outsideNowMs = useMemo(
    () => openExcursions.reduce((total, excursion) => total + Math.max(0, now - Date.parse(excursion.startedAt)), 0),
    [openExcursions, now],
  );

  const sortedStages = useMemo(() => [...stages].sort((a, b) => a.order - b.order), [stages]);
  const maxStageOccupancy = useMemo(
    () => Math.max(1, ...sortedStages.map((stage) => occupancy[stage.id] ?? 0)),
    [sortedStages, occupancy],
  );

  useEffect(() => {
    let active = true;
    const refresh = async (initial = false) => {
      try {
        const [stagesResponse, summaryResponse, holdResponse] = await Promise.all([
          configClient.getWorkflowStages(),
          dashboardClient.getSummary(),
          reportsClient.getReport<{ totals: typeof clockTotals; clocks: ClockRow[] }>(
            "movement-hold-time",
            { from: new Date(Date.now() - 7 * 86_400_000).toISOString() },
          ),
        ]);
        if (!active) return;

        if (stagesResponse.ok && stagesResponse.data) {
          setStages(stagesResponse.data.stages);
          setOccupancy(stagesResponse.data.occupancy ?? {});
        }
        if (summaryResponse.ok && summaryResponse.data) {
          setSummary(summaryResponse.data);
        }
        if (holdResponse.ok && holdResponse.data) {
          setClocks(holdResponse.data.clocks ?? []);
          setClockTotals(holdResponse.data.totals ?? { events: 0, exceededClocks: 0, warningClocks: 0 });
        }

        const failed = [stagesResponse, summaryResponse, holdResponse].filter((res) => !res.ok);
        setError(failed.length === 3 ? "Could not reach the monitoring service. Please refresh." : "");
        setLastRefresh(new Date());
      } catch (loadError) {
        console.error("Could not load dashboard summary:", loadError);
        if (active) setError("Could not load the floor board. Please refresh.");
      } finally {
        if (active && initial) setLoading(false);
      }
    };

    void refresh(true);
    const interval = window.setInterval(() => void refresh(), 60_000);
    const unsubscribe = Storage.subscribe((key) => {
      if (key === "binders") void refresh();
    });

    return () => {
      active = false;
      window.clearInterval(interval);
      unsubscribe();
    };
  }, [refreshTick]);

  const totals = summary?.totals;
  const alerting = (openExcursions.length > 0 ? 1 : 0) + (clockTotals.warningClocks > 0 ? 1 : 0) + (clockTotals.exceededClocks > 0 ? 1 : 0);

  return (
    <AppLayout>
      <div className="flex w-full flex-col pb-12">
        {/* ── Header ─────────────────────────────────────────── */}
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3 py-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-headline-lg text-headline-lg font-semibold tracking-tight text-on-surface">
                Floor Overview
              </h1>
              <span className="flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-label-sm text-[11px] font-semibold uppercase tracking-wider text-emerald-800">
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full motion-safe:animate-ping rounded-full bg-emerald-500 opacity-75" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
                </span>
                Live
              </span>
              {alerting > 0 && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-label-sm text-[11px] font-semibold uppercase tracking-wider text-amber-800">
                  {alerting} attention {alerting === 1 ? "item" : "items"}
                </span>
              )}
            </div>
            <p className="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">
              Everything moving on the floor right now — read top to bottom in two seconds.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] tabular-nums text-on-surface-variant">
              {lastRefresh ? `Updated ${lastRefresh.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}` : ""}
            </span>
            <button
              type="button"
              onClick={() => setRefreshTick((t) => t + 1)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-outline-variant bg-surface-container-lowest px-3 text-sm font-semibold text-on-surface-variant transition-colors hover:bg-surface-container"
            >
              <span className="material-symbols-outlined text-[18px]">refresh</span>
              Refresh
            </button>
            <Link
              href="/binders/new"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-sm font-semibold text-on-primary shadow-sm transition-colors hover:bg-primary-container"
            >
              <span className="material-symbols-outlined text-[18px]">add</span>
              New Binder
            </Link>
          </div>
        </div>

        {error && (
          <p role="alert" className="mb-4 rounded-lg bg-error-container/50 p-3 text-sm text-on-error-container">
            {error}
          </p>
        )}
        {loading && <p className="mb-4 text-sm text-on-surface-variant">Loading floor board…</p>}

        {/* ── 1. Command band — the six numbers that matter ── */}
        <section className="relative mb-5 overflow-hidden rounded-2xl bg-slate-950 shadow-lg ring-1 ring-white/10">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-400/70 to-transparent" />
          <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-cyan-500/10 blur-3xl" />
          <div className="relative flex items-center justify-between px-5 pt-4">
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.25em] text-slate-500">
              Floor status · live
            </span>
            <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-slate-600">
              21 CFR Part 11
            </span>
          </div>
          <div className="relative mt-2 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 xl:divide-x xl:divide-white/[0.08]">
            <CommandStat
              label="Batches live"
              value={totals ? String(totals.batches) : "—"}
              sub="in progress"
              href="/binders"
            />
            <CommandStat
              label="Trays in cold storage"
              value={totals ? String(totals.traysInColdRooms) : "—"}
              sub={totals ? `of ${totals.trays} trays` : "loading"}
              tone="sky"
              href="/cold-room-map"
            />
            <CommandStat
              label="Outside cold room"
              value={totals ? String(openExcursions.length) : "—"}
              sub={openExcursions.length > 0 ? `out for ${fmtHms(outsideNowMs)} total` : "all accounted for"}
              tone={openExcursions.length > 0 ? "amber" : "emerald"}
              href="/movements"
              pulse={openExcursions.length > 0}
            />
            <CommandStat
              label="Hold warnings"
              value={String(clockTotals.warningClocks)}
              sub="≥80% of window"
              tone={clockTotals.warningClocks > 0 ? "amber" : "default"}
              href="/reports"
            />
            <CommandStat
              label="Hold exceeded"
              value={String(clockTotals.exceededClocks)}
              sub={clockTotals.exceededClocks > 0 ? "QA review needed" : "none"}
              tone={clockTotals.exceededClocks > 0 ? "red" : "default"}
              href="/reports"
              pulse={clockTotals.exceededClocks > 0}
            />
            <CommandStat
              label="Movements today"
              value={totals ? String(totals.movementsToday) : "—"}
              sub="chain-of-custody"
              tone="emerald"
              href="/movements"
            />
          </div>
        </section>

        {/* ── 2. Stage pipeline — where every tray is right now ── */}
        <section className="relative mb-4 overflow-hidden rounded-xl border border-outline-variant/50 bg-surface-container-lowest shadow-sm">
          <div className="flex items-center justify-between border-b border-outline-variant/40 bg-surface-container-low/30 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px] text-primary">linear_scale</span>
              <h2 className="font-headline-sm text-body-md font-semibold text-on-surface">Where product is right now</h2>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-on-surface-variant">
              {sortedStages.reduce((sum, stage) => sum + (occupancy[stage.id] ?? 0), 0)} trays · {sortedStages.length} phases
            </span>
          </div>
          <div className="flex gap-2 overflow-x-auto p-4">
            {sortedStages.map((stage, index) => {
              const count = occupancy[stage.id] ?? 0;
              const kind = STAGE_KIND_STYLE[stage.kind] ?? STAGE_KIND_STYLE.PROCESS;
              const isCorridor = stage.kind === "CORRIDOR";
              const share = Math.round((count / maxStageOccupancy) * 100);
              return (
                <React.Fragment key={stage.id}>
                  {index > 0 && (
                    <span className="flex shrink-0 items-center self-center text-outline-variant">
                      <span className="material-symbols-outlined text-[16px]">chevron_right</span>
                    </span>
                  )}
                  <Link
                    href="/movements"
                    className={`group flex w-[132px] shrink-0 flex-col gap-1.5 rounded-lg border px-3 py-3 text-center transition-all hover:-translate-y-0.5 hover:shadow-md ${
                      isCorridor
                        ? "border-dashed border-teal-300 bg-teal-50/60 hover:border-teal-400 hover:bg-teal-50"
                        : "border-outline-variant/50 bg-surface-container-lowest hover:border-primary/50"
                    } ${count === 0 ? "opacity-60" : ""}`}
                    title={`${stage.name} — ${count} tray${count === 1 ? "" : "s"}`}
                  >
                    <span className={`self-center rounded border px-1.5 py-px font-label-sm text-[9px] font-bold uppercase tracking-wider ${kind.chip}`}>
                      {kind.label}
                    </span>
                    <span className="min-h-[28px] text-[11px] font-medium leading-tight text-on-surface-variant">
                      {stage.name}
                    </span>
                    <span className={`font-mono text-2xl font-bold tabular-nums leading-none ${count > 0 ? "text-on-surface" : "text-outline"}`}>
                      {count}
                    </span>
                    <div className="h-1 overflow-hidden rounded-full bg-surface-container">
                      <div
                        className={`h-full rounded-full transition-[width] duration-500 ${isCorridor ? "bg-teal-400" : count > 0 ? "bg-primary/70" : "bg-transparent"}`}
                        style={{ width: `${share}%` }}
                      />
                    </div>
                  </Link>
                </React.Fragment>
              );
            })}
            {sortedStages.length === 0 && (
              <p className="px-3 py-4 text-sm text-on-surface-variant">No workflow stages configured.</p>
            )}
          </div>
        </section>

        {/* ── 2b. Today's pulse — charts ────────────────────── */}
        <section className="mb-4 grid grid-cols-1 gap-4 md:grid-cols-12">
          {/* Movement mix donut */}
          <div className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4 shadow-sm md:col-span-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-headline-sm text-body-md font-semibold text-on-surface">Movement mix today</h3>
              <span className="font-mono text-[11px] tabular-nums text-on-surface-variant">
                {totals?.movementsToday ?? 0} events
              </span>
            </div>
            <MixDonut mix={summary?.movementMixToday ?? []} total={totals?.movementsToday ?? 0} />
          </div>

          {/* Hourly movements area */}
          <div className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4 shadow-sm md:col-span-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-headline-sm text-body-md font-semibold text-on-surface">Movements by hour</h3>
              <span className="font-mono text-[11px] tabular-nums text-on-surface-variant">today, server time</span>
            </div>
            <HourlyArea hours={summary?.hourlyMovements ?? []} now={now} />
          </div>

          {/* Time outside cold room today */}
          <div className="flex flex-col justify-between rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4 shadow-sm md:col-span-3">
            <div className="flex items-center justify-between">
              <h3 className="font-headline-sm text-body-md font-semibold text-on-surface">Outside cold room</h3>
              <span className="material-symbols-outlined text-[18px] text-teal-600">ac_unit</span>
            </div>
            <div className="my-3">
              <p className="font-mono text-3xl font-bold tabular-nums leading-none text-on-surface">
                {fmtHms(
                  (summary?.timeOutsideToday.totalMs ?? 0) +
                    openExcursions.length * Math.max(0, now - fetchedAt),
                )}
              </p>
              <p className="mt-1.5 text-[11px] text-on-surface-variant">
                total time outside today · {summary?.timeOutsideToday.excursionCount ?? 0} excursion{(summary?.timeOutsideToday.excursionCount ?? 0) === 1 ? "" : "s"}
              </p>
            </div>
            <Link href="/reports/inspection-record" className="text-xs font-semibold text-primary hover:underline">
              Inspection record →
            </Link>
          </div>
        </section>

        {/* ── 3. Attention + live boards ─────────────────────── */}
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-12">
          {/* Left: hold-clock attention list */}
          <section className="overflow-hidden rounded-xl border border-outline-variant/50 bg-surface-container-lowest shadow-sm xl:col-span-7">
            <div className="flex items-center justify-between border-b border-outline-variant/40 bg-surface-container-low/30 px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-amber-600">timer</span>
                <h2 className="font-headline-sm text-body-md font-semibold text-on-surface">Needs attention</h2>
                {(clockTotals.exceededClocks > 0 || clockTotals.warningClocks > 0) && (
                  <span className="rounded bg-surface-container px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-on-surface-variant">
                    {clockTotals.exceededClocks} over · {clockTotals.warningClocks} warn
                  </span>
                )}
              </div>
              <Link href="/reports" className="text-xs font-semibold text-primary hover:underline">
                All clocks →
              </Link>
            </div>
            <div className="divide-y divide-outline-variant/30">
              {attentionClocks.length === 0 && (
                <div className="flex items-center gap-3 px-4 py-6">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 ring-4 ring-emerald-50/50">
                    <span className="material-symbols-outlined text-[22px]">check_circle</span>
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-on-surface">All hold clocks within limits</p>
                    <p className="text-xs text-on-surface-variant">No tray is approaching or past its stage window.</p>
                  </div>
                </div>
              )}
              {attentionClocks.map((clock) => {
                const exceeded = clock.level === "EXCEEDED";
                const effectiveElapsed = clock.elapsedMs + Math.max(0, now - fetchedAt);
                const pct = clock.limitMs > 0 ? Math.min(100, (effectiveElapsed / clock.limitMs) * 100) : 0;
                return (
                  <Link
                    key={clock.clockKey}
                    href={`/binders/${clock.binderId}`}
                    className={`flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-container-low/60 ${
                      exceeded ? "bg-red-50/40" : "bg-amber-50/30"
                    }`}
                  >
                    <span
                      className={`h-8 w-1 shrink-0 rounded-full ${exceeded ? "bg-error" : "bg-amber-500"}`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className={`truncate text-sm font-semibold ${exceeded ? "text-error" : "text-amber-800"}`}>
                          {clock.productName ?? clock.binderId}
                        </span>
                        <span className="shrink-0 rounded bg-surface-container px-1.5 py-px font-mono text-[10px] tabular-nums text-on-surface-variant">
                          {clock.lotNo ?? "—"}
                        </span>
                        <span className="shrink-0 rounded bg-surface-container px-1.5 py-px font-mono text-[10px] tabular-nums text-on-surface-variant">
                          Tray {clock.trayId.split("-").pop()}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-on-surface-variant">
                        {clock.ruleName ?? "Hold window"}
                        {exceeded && ` · over by ${fmtHms(effectiveElapsed - clock.limitMs)}`}
                      </p>
                    </div>
                    <div className="w-28 shrink-0 sm:w-40">
                      <div className="mb-1 flex items-center justify-between font-mono text-[10px] tabular-nums">
                        <span className={exceeded ? "font-bold text-error" : "font-semibold text-amber-700"}>
                          {fmtHms(effectiveElapsed)}
                        </span>
                        <span className="text-on-surface-variant">/ {fmtHms(clock.limitMs)}</span>
                      </div>
                      <div className={`h-1.5 overflow-hidden rounded-full ${exceeded ? "bg-error-container" : "bg-amber-100"}`}>
                        <div
                          className={`h-full rounded-full transition-[width] duration-1000 ${exceeded ? "bg-error" : "bg-amber-500"}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                    <span className="material-symbols-outlined shrink-0 text-[18px] text-outline-variant">chevron_right</span>
                  </Link>
                );
              })}
            </div>
          </section>

          {/* Right: outside-cold-room board + live feed */}
          <section className="flex flex-col gap-4 xl:col-span-5">
            <div className="overflow-hidden rounded-xl border border-outline-variant/50 bg-surface-container-lowest shadow-sm">
              <div className="flex items-center justify-between border-b border-outline-variant/40 bg-surface-container-low/30 px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[18px] text-teal-600">ac_unit</span>
                  <h2 className="font-headline-sm text-body-md font-semibold text-on-surface">Outside cold room</h2>
                </div>
                {openExcursions.length > 0 ? (
                  <span className="rounded-md bg-amber-100 px-2 py-1 font-mono text-[11px] font-bold tabular-nums text-amber-900">
                    {openExcursions.length} out · {fmtHms(outsideNowMs)}
                  </span>
                ) : (
                  <span className="rounded-md bg-emerald-50 px-2 py-1 font-mono text-[11px] font-bold text-emerald-800">
                    clear
                  </span>
                )}
              </div>
              <div className="max-h-[300px] divide-y divide-outline-variant/30 overflow-y-auto">
                {openExcursions.length === 0 && (
                  <div className="flex items-center gap-3 px-4 py-5">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 ring-4 ring-emerald-50/50">
                      <span className="material-symbols-outlined text-[22px]">verified</span>
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-on-surface">All trays accounted for</p>
                      <p className="text-xs text-on-surface-variant">Nothing is currently outside cold storage.</p>
                    </div>
                  </div>
                )}
                {openExcursions.map((excursion) => {
                  const elapsed = Math.max(0, now - Date.parse(excursion.startedAt));
                  return (
                    <Link
                      key={excursion.id}
                      href={`/binders/${excursion.binderId}`}
                      className="group flex items-center gap-3 bg-amber-50/40 px-4 py-3 transition-colors hover:bg-amber-50/70"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-on-surface">
                            {excursion.productName}
                          </span>
                          <span className="shrink-0 rounded bg-amber-200/70 px-1.5 py-px font-mono text-[10px] font-bold tabular-nums text-amber-900">
                            Tray {excursion.trayNumber}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-on-surface-variant">
                          {excursion.lotNo} · out {fmtClockTime(excursion.startedAt)} by {excursion.startedByName}
                          {excursion.remarks ? ` — ${excursion.remarks}` : ""}
                        </p>
                      </div>
                      <span className="flex shrink-0 items-center gap-1.5 font-mono text-base font-bold tabular-nums text-amber-800">
                        <span className="relative flex h-2 w-2">
                          <span className="absolute inline-flex h-full w-full motion-safe:animate-ping rounded-full bg-amber-500 opacity-75" />
                          <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
                        </span>
                        {fmtHms(elapsed)}
                      </span>
                    </Link>
                  );
                })}
              </div>
              <div className="border-t border-outline-variant/40 px-4 py-2">
                <Link href="/reports/inspection-record" className="text-xs font-semibold text-primary hover:underline">
                  Inspection record →
                </Link>
              </div>
            </div>

            {/* Live feed */}
            <div className="overflow-hidden rounded-xl border border-outline-variant/50 bg-surface-container-lowest shadow-sm">
              <div className="flex items-center justify-between border-b border-outline-variant/40 bg-surface-container-low/30 px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[18px] text-primary">sensors</span>
                  <h2 className="font-headline-sm text-body-md font-semibold text-on-surface">Live feed</h2>
                </div>
                <span className="font-mono text-[11px] tabular-nums text-on-surface-variant">
                  {summary?.recentEvents.length ?? 0} latest
                </span>
              </div>
              <div className="max-h-[340px] divide-y divide-outline-variant/20 overflow-y-auto">
                {(summary?.recentEvents ?? []).map((event) => (
                  <div key={event.id} className="flex items-center gap-2.5 px-4 py-2">
                    <span className="w-16 shrink-0 font-mono text-[10px] tabular-nums text-on-surface-variant">
                      {fmtAgo(event.at, now)}
                    </span>
                    <span className={`shrink-0 rounded border px-1.5 py-px font-mono text-[9px] font-bold uppercase ${EVENT_TYPE_STYLE[event.type] ?? "bg-surface-container text-on-surface-variant border-outline-variant"}`}>
                      {event.type.replace(/_/g, " ")}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs text-on-surface">
                      {event.remarks || event.productName}
                    </span>
                    <span className="shrink-0 truncate text-[10px] text-on-surface-variant">{event.actorName}</span>
                  </div>
                ))}
                {(summary?.recentEvents.length ?? 0) === 0 && (
                  <p className="px-4 py-5 text-sm text-on-surface-variant">No movements recorded yet.</p>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* ── 4. Work surface ────────────────────────────────── */}
        <div className="mt-4">
          <ProductMovementConsole />
        </div>
      </div>
    </AppLayout>
  );
}

const MIX_COLORS: Record<string, string> = {
  STAGE_ENTER: "#38bdf8",
  STAGE_EXIT: "#94a3b8",
  LOAD: "#22d3ee",
  UNLOAD: "#fbbf24",
  RECEIVED: "#a78bfa",
};
const MIX_FALLBACK = "#64748b";

function MixDonut({ mix, total }: { mix: { type: string; count: number }[]; total: number }) {
  const segments = mix.filter((row) => row.count > 0);
  const grand = total > 0 ? total : segments.reduce((sum, row) => sum + row.count, 0);
  if (grand === 0) {
    return <p className="py-6 text-center text-sm text-on-surface-variant">No movements recorded yet today.</p>;
  }
  let cursor = 0;
  const stops = segments.map((row) => {
    const color = MIX_COLORS[row.type] ?? MIX_FALLBACK;
    const start = cursor;
    cursor += (row.count / grand) * 100;
    return `${color} ${start}% ${cursor}%`;
  });
  return (
    <div className="flex items-center gap-4">
      <div className="relative h-28 w-28 shrink-0">
        <div
          className="h-full w-full rounded-full"
          style={{ background: `conic-gradient(${stops.join(", ")})` }}
          role="img"
          aria-label={`Movement mix: ${segments.map((row) => `${row.type} ${row.count}`).join(", ")}`}
        />
        <div className="absolute inset-[26%] flex flex-col items-center justify-center rounded-full bg-surface-container-lowest">
          <span className="font-mono text-lg font-bold tabular-nums leading-none text-on-surface">{grand}</span>
          <span className="text-[9px] uppercase tracking-wide text-on-surface-variant">events</span>
        </div>
      </div>
      <ul className="flex min-w-0 flex-1 flex-col gap-1">
        {segments.slice(0, 5).map((row) => (
          <li key={row.type} className="flex items-center gap-1.5 text-[11px]">
            <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: MIX_COLORS[row.type] ?? MIX_FALLBACK }} />
            <span className="truncate text-on-surface-variant">{row.type.replace(/_/g, " ")}</span>
            <span className="ml-auto shrink-0 font-mono font-semibold tabular-nums text-on-surface">{row.count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const CHART_W = 560;
const CHART_H = 140;
const CHART_PAD = 4;

function HourlyArea({ hours, now }: { hours: { hour: string; count: number }[]; now: number }) {
  const buckets = useMemo(() => {
    const counts = new Array(24).fill(0) as number[];
    for (const row of hours) {
      const hour = new Date(row.hour).getUTCHours();
      counts[hour] = (counts[hour] ?? 0) + row.count;
    }
    return counts;
  }, [hours]);

  const max = Math.max(1, ...buckets);
  const slot = (CHART_W - CHART_PAD * 2) / 24;
  const points = buckets.map((count, hour) => {
    const x = CHART_PAD + slot * hour + slot / 2;
    const y = CHART_H - CHART_PAD - (count / max) * (CHART_H - CHART_PAD * 2 - 14);
    return { x, y, count, hour };
  });
  const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${points[points.length - 1].x.toFixed(1)},${CHART_H - CHART_PAD} L${points[0].x.toFixed(1)},${CHART_H - CHART_PAD} Z`;
  const currentHour = new Date(now).getUTCHours();
  const currentPoint = points[currentHour];

  return (
    <div>
      <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} className="h-36 w-full" preserveAspectRatio="none" role="img" aria-label="Movements per hour today">
        <defs>
          <linearGradient id="hourly-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((f) => (
          <line
            key={f}
            x1={CHART_PAD}
            x2={CHART_W - CHART_PAD}
            y1={CHART_PAD + (CHART_H - CHART_PAD * 2) * f}
            y2={CHART_PAD + (CHART_H - CHART_PAD * 2) * f}
            stroke="#e2e8f0"
            strokeWidth="1"
            strokeDasharray="3 5"
          />
        ))}
        <path d={areaPath} fill="url(#hourly-fill)" />
        <path d={linePath} fill="none" stroke="#0284c7" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {currentPoint && (
          <>
            <circle cx={currentPoint.x} cy={currentPoint.y} r="7" fill="#0284c7" opacity="0.2" />
            <circle cx={currentPoint.x} cy={currentPoint.y} r="3.5" fill="#0284c7" />
          </>
        )}
        {[0, 6, 12, 18, 23].map((hour) => (
          <text
            key={hour}
            x={CHART_PAD + slot * hour + slot / 2}
            y={CHART_H - 2}
            textAnchor="middle"
            className="fill-slate-400"
            fontSize="9"
            fontFamily="monospace"
          >
            {pad2(hour)}
          </text>
        ))}
      </svg>
      <p className="mt-1 text-center font-mono text-[10px] tabular-nums text-on-surface-variant">
        peak {max} events/hr{currentPoint && currentPoint.count > 0 ? ` · now ${currentPoint.count}` : ""}
      </p>
    </div>
  );
}

function CommandStat({
  label,
  value,
  sub,
  tone = "default",
  href,
  pulse = false,
}: {
  label: string;
  value: string;
  sub: string;
  tone?: "default" | "sky" | "amber" | "red" | "emerald";
  href: string;
  pulse?: boolean;
}) {
  const valueColor = {
    default: "text-white",
    sky: "text-sky-300",
    amber: "text-amber-300",
    red: "text-red-400",
    emerald: "text-emerald-300",
  }[tone];
  const alertBg = {
    default: "hover:bg-white/[0.04]",
    sky: "hover:bg-sky-400/[0.06]",
    amber: "bg-amber-400/[0.05] hover:bg-amber-400/[0.09]",
    red: "bg-red-400/[0.06] hover:bg-red-400/[0.1]",
    emerald: "hover:bg-emerald-400/[0.05]",
  }[tone];
  const labelColor = {
    default: "text-slate-500",
    sky: "text-sky-400/80",
    amber: "text-amber-400/80",
    red: "text-red-400/80",
    emerald: "text-emerald-400/80",
  }[tone];
  return (
    <Link
      href={href}
      className={`group flex flex-col gap-1.5 px-5 py-4 transition-colors ${alertBg} ${tone === "amber" || tone === "red" ? "" : ""}`}
    >
      <span className={`flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.18em] ${labelColor}`}>
        {label}
        {pulse && <span className="h-1.5 w-1.5 rounded-full bg-current motion-safe:animate-pulse" />}
      </span>
      <span className={`font-mono text-[26px] font-bold leading-none tabular-nums ${valueColor}`}>{value}</span>
      <span className="truncate font-caption text-[10px] text-slate-500">{sub}</span>
    </Link>
  );
}
