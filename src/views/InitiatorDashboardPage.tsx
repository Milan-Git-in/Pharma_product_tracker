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

const STAGE_KIND_STYLE: Record<string, { dot: string; chip: string; label: string }> = {
  START: { dot: "bg-sky-500", chip: "bg-sky-50 text-sky-800 border-sky-200", label: "Start" },
  PROCESS: { dot: "bg-violet-500", chip: "bg-violet-50 text-violet-800 border-violet-200", label: "Process" },
  STORAGE: { dot: "bg-cyan-600", chip: "bg-cyan-50 text-cyan-800 border-cyan-200", label: "Storage" },
  END: { dot: "bg-emerald-600", chip: "bg-emerald-50 text-emerald-800 border-emerald-200", label: "End" },
  CORRIDOR: { dot: "bg-teal-500", chip: "bg-teal-50 text-teal-800 border-teal-300 border-dashed", label: "Transit" },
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

  const sortedStages = useMemo(
    () => [...stages].sort((a, b) => a.order - b.order),
    [stages],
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
              <span className="flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 font-label-sm text-[11px] font-semibold uppercase tracking-wider text-emerald-800 border border-emerald-200">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                Live
              </span>
            </div>
            <p className="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">
              Everything moving on the floor right now — read top to bottom in two seconds.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-on-surface-variant">
              {lastRefresh ? `Updated ${lastRefresh.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}` : ""}
            </span>
            <button
              type="button"
              onClick={() => setRefreshTick((t) => t + 1)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-outline-variant bg-surface-container-lowest px-3 text-sm font-semibold text-on-surface-variant hover:bg-surface-container"
            >
              <span className="material-symbols-outlined text-[18px]">refresh</span>
              Refresh
            </button>
            <Link
              href="/binders/new"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-sm font-semibold text-on-primary shadow-sm hover:bg-primary-container"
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

        {/* ── 1. Status ribbon — the six numbers that matter ── */}
        <section className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-outline-variant/50 bg-outline-variant/40 shadow-sm sm:grid-cols-3 xl:grid-cols-6">
          <RibbonCell
            icon="inventory_2"
            label="Batches live"
            value={totals ? String(totals.batches) : "—"}
            sub="in progress"
            href="/binders"
          />
          <RibbonCell
            icon="ac_unit"
            label="Trays in cold storage"
            value={totals ? String(totals.traysInColdRooms) : "—"}
            sub={totals ? `of ${totals.trays} trays` : "loading"}
            tone="info"
            href="/cold-room-map"
          />
          <RibbonCell
            icon="move_up"
            label="Outside cold room"
            value={totals ? String(openExcursions.length) : "—"}
            sub={totals && openExcursions.length > 0 ? `out for ${fmtHms(outsideNowMs)} total` : "all accounted for"}
            tone={openExcursions.length > 0 ? "warn" : "ok"}
            href="/movements"
            live={openExcursions.length > 0}
          />
          <RibbonCell
            icon="hourglass_top"
            label="Hold warnings"
            value={String(clockTotals.warningClocks)}
            sub="≥80% of window"
            tone={clockTotals.warningClocks > 0 ? "warn" : "ok"}
            href="/reports"
          />
          <RibbonCell
            icon="error"
            label="Hold exceeded"
            value={String(clockTotals.exceededClocks)}
            sub={clockTotals.exceededClocks > 0 ? "QA review needed" : "none"}
            tone={clockTotals.exceededClocks > 0 ? "danger" : "ok"}
            href="/reports"
            live={clockTotals.exceededClocks > 0}
          />
          <RibbonCell
            icon="swap_horiz"
            label="Movements today"
            value={totals ? String(totals.movementsToday) : "—"}
            sub="chain-of-custody"
            href="/movements"
          />
        </section>

        {/* ── 2. Stage pipeline — where every tray is right now ── */}
        <section className="mb-4 overflow-hidden rounded-xl border border-outline-variant/50 bg-surface-container-lowest shadow-sm">
          <div className="flex items-center justify-between border-b border-outline-variant/40 bg-surface-container-low/30 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px] text-primary">linear_scale</span>
              <h2 className="font-headline-sm text-body-md font-semibold text-on-surface">Where product is right now</h2>
            </div>
            <span className="font-mono text-[11px] text-on-surface-variant">
              {sortedStages.reduce((sum, stage) => sum + (occupancy[stage.id] ?? 0), 0)} trays across {sortedStages.length} phases
            </span>
          </div>
          <div className="flex gap-2 overflow-x-auto p-3">
            {sortedStages.map((stage, index) => {
              const count = occupancy[stage.id] ?? 0;
              const kind = STAGE_KIND_STYLE[stage.kind] ?? STAGE_KIND_STYLE.PROCESS;
              const isCorridor = stage.kind === "CORRIDOR";
              return (
                <React.Fragment key={stage.id}>
                  {index > 0 && (
                    <span className="flex shrink-0 items-center text-outline-variant">
                      <span className="material-symbols-outlined text-[16px]">chevron_right</span>
                    </span>
                  )}
                  <Link
                    href="/movements"
                    className={`group flex min-w-[110px] shrink-0 flex-col items-center gap-1 rounded-lg border px-3 py-2.5 text-center transition-colors ${
                      isCorridor
                        ? "border-dashed border-teal-300 bg-teal-50/60 hover:bg-teal-50"
                        : "border-outline-variant/50 bg-surface-container-lowest hover:border-primary/50"
                    } ${count === 0 ? "opacity-60" : ""}`}
                    title={`${stage.name} — ${count} tray${count === 1 ? "" : "s"}`}
                  >
                    <span className={`rounded border px-1.5 py-px font-label-sm text-[9px] font-bold uppercase tracking-wider ${kind.chip}`}>
                      {kind.label}
                    </span>
                    <span className="max-w-[120px] truncate text-[11px] font-medium text-on-surface-variant">
                      {stage.name}
                    </span>
                    <span className={`font-mono text-lg font-bold tabular-nums ${count > 0 ? "text-on-surface" : "text-outline"}`}>
                      {count}
                    </span>
                    <span className="font-caption text-[9px] uppercase tracking-wide text-on-surface-variant">
                      {count === 1 ? "tray" : "trays"}
                    </span>
                  </Link>
                </React.Fragment>
              );
            })}
            {sortedStages.length === 0 && (
              <p className="px-3 py-4 text-sm text-on-surface-variant">No workflow stages configured.</p>
            )}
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
                  <span className="rounded bg-surface-container px-2 py-0.5 font-mono text-[11px] font-semibold text-on-surface-variant">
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
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                    <span className="material-symbols-outlined text-[20px]">check_circle</span>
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
                      exceeded ? "border-l-2 border-l-error" : "border-l-2 border-l-amber-500"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className={`truncate text-sm font-semibold ${exceeded ? "text-error" : "text-amber-800"}`}>
                          {clock.productName ?? clock.binderId}
                        </span>
                        <span className="shrink-0 rounded bg-surface-container px-1.5 py-px font-mono text-[10px] text-on-surface-variant">
                          {clock.lotNo ?? "—"}
                        </span>
                        <span className="shrink-0 rounded bg-surface-container px-1.5 py-px font-mono text-[10px] text-on-surface-variant">
                          Tray {clock.trayId.split("-").pop()}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-on-surface-variant">
                        {clock.ruleName ?? "Hold window"}
                        {exceeded && ` · over by ${fmtHms(effectiveElapsed - clock.limitMs)}`}
                      </p>
                    </div>
                    <div className="w-28 shrink-0 sm:w-40">
                      <div className="mb-1 flex items-center justify-between font-mono text-[10px]">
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
                  <span className="rounded bg-amber-100 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-900">
                    {openExcursions.length} out · {fmtHms(outsideNowMs)}
                  </span>
                ) : (
                  <span className="rounded bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-800">
                    clear
                  </span>
                )}
              </div>
              <div className="max-h-[300px] divide-y divide-outline-variant/30 overflow-y-auto">
                {openExcursions.length === 0 && (
                  <div className="flex items-center gap-3 px-4 py-5">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                      <span className="material-symbols-outlined text-[20px]">verified</span>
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
                      className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-container-low/60"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-on-surface">
                            {excursion.productName}
                          </span>
                          <span className="shrink-0 rounded bg-amber-100 px-1.5 py-px font-mono text-[10px] font-bold text-amber-900">
                            Tray {excursion.trayNumber}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-on-surface-variant">
                          {excursion.lotNo} · out {fmtClockTime(excursion.startedAt)} by {excursion.startedByName}
                          {excursion.remarks ? ` — ${excursion.remarks}` : ""}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-sm font-bold tabular-nums text-amber-800">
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
                <span className="font-mono text-[11px] text-on-surface-variant">
                  {summary?.recentEvents.length ?? 0} latest
                </span>
              </div>
              <div className="max-h-[340px] divide-y divide-outline-variant/20 overflow-y-auto">
                {(summary?.recentEvents ?? []).map((event) => (
                  <div key={event.id} className="flex items-center gap-2.5 px-4 py-2">
                    <span className="w-14 shrink-0 font-mono text-[10px] tabular-nums text-on-surface-variant">
                      {fmtClockTime(event.at)}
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

function RibbonCell({
  icon,
  label,
  value,
  sub,
  tone = "default",
  href,
  live = false,
}: {
  icon: string;
  label: string;
  value: string;
  sub: string;
  tone?: "default" | "info" | "warn" | "danger" | "ok";
  href: string;
  live?: boolean;
}) {
  const toneStyle = {
    default: "",
    info: "bg-sky-50/60",
    warn: "bg-amber-50/70",
    danger: "bg-red-50/70",
    ok: "bg-emerald-50/50",
  }[tone];
  const valueStyle = {
    default: "text-on-surface",
    info: "text-sky-800",
    warn: "text-amber-800",
    danger: "text-error",
    ok: "text-emerald-800",
  }[tone];
  return (
    <Link href={href} className={`group flex flex-col gap-1 bg-surface-container-lowest px-4 py-3 transition-colors hover:bg-surface-container-low ${toneStyle}`}>
      <span className="flex items-center gap-1.5 font-caption text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
        <span className="material-symbols-outlined text-[14px]">{icon}</span>
        {label}
        {live && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}
      </span>
      <span className={`font-headline-xl text-headline-lg font-bold tabular-nums ${valueStyle}`}>{value}</span>
      <span className="truncate font-caption text-[10px] text-on-surface-variant">{sub}</span>
    </Link>
  );
}
