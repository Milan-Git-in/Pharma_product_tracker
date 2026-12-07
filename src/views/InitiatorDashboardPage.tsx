"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { BrowserQRCodeReader, IScannerControls } from "@zxing/browser";
import { ChecksumException, FormatException, NotFoundException } from "@zxing/library";
import AppLayout from "@/components/layout/AppLayout";
import { WorkflowStage } from "@/domain/types";
import { configClient } from "@/services/config-client";
import { dashboardClient, DashboardSummary } from "@/services/dashboard-client";
import { bindersClient } from "@/services/binders-client";
import { apiRequest } from "@/services/http-client";
import { Storage } from "@/services/storage";
import { useSession } from "@/services/session";

type Level = "OK" | "WARNING" | "EXCEEDED";
type Timeframe = "daily" | "weekly" | "monthly" | "tillDate";

const LEVEL_BORDER: Record<Level, string> = {
  OK: "border-primary",
  WARNING: "border-[#B45309]",
  EXCEEDED: "border-error",
};
const LEVEL_TEXT: Record<Level, string> = {
  OK: "text-primary",
  WARNING: "text-[#B45309]",
  EXCEEDED: "text-error",
};
const PIE_COLORS = { EXCEEDED: "#ba1a1a", WARNING: "#B45309", OK: "#00465c" } as const;

const MIX_STYLE: Record<string, { bar: string; label: string; order: number }> = {
  STAGE_ENTER: { bar: "bg-primary", label: "STAGE_ENTER", order: 0 },
  STAGE_EXIT: { bar: "bg-secondary", label: "STAGE_EXIT", order: 1 },
  LOAD: { bar: "bg-[#16a34a]", label: "LOAD", order: 2 },
  UNLOAD: { bar: "bg-error", label: "UNLOAD", order: 3 },
  RECEIVED: { bar: "bg-[#B45309]", label: "RECEIVED", order: 4 },
  TRANSFER: { bar: "bg-tertiary", label: "TRANSFER", order: 5 },
};

const EVENT_BADGE: Record<string, string> = {
  STAGE_ENTER: "bg-secondary-container text-on-secondary-container",
  STAGE_EXIT: "bg-surface-container text-on-surface-variant",
  LOAD: "bg-[#DCFCE7] text-[#14532D]",
  UNLOAD: "bg-error-container text-on-error-container",
  RECEIVED: "bg-[#FEF3C7] text-[#78350F]",
  TRANSFER: "bg-surface-container text-on-surface-variant",
};

const KIND_ABBR: Record<string, string> = {
  START: "START",
  STORAGE: "STOR",
  PROCESS: "PROC",
  END: "END",
  CORRIDOR: "CORR",
};

const TIMEFRAME_LABEL: Record<Timeframe, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  tillDate: "Till Date",
};

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function fmtClockTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

function fmtHms(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${pad2(Math.floor(totalSeconds / 3600))}:${pad2(Math.floor((totalSeconds % 3600) / 60))}:${pad2(totalSeconds % 60)}`;
}

function polarToXY(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function wedgePath(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToXY(cx, cy, r, startAngle);
  const end = polarToXY(cx, cy, r, endAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`;
}

export default function InitiatorDashboardPage() {
  const { currentUser } = useSession();
  const [stages, setStages] = useState<WorkflowStage[]>([]);
  const [occupancy, setOccupancy] = useState<Record<string, number>>({});
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [eventFilter, setEventFilter] = useState<string>("ALL");
  const [timeframe, setTimeframe] = useState<Timeframe>("daily");

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    const refresh = async (initial = false) => {
      try {
        const [stagesResponse, summaryResponse] = await Promise.all([
          configClient.getWorkflowStages(),
          dashboardClient.getSummary(currentUser?.userId),
        ]);
        if (!active) return;
        if (stagesResponse.ok && stagesResponse.data) {
          setStages(stagesResponse.data.stages);
          setOccupancy(stagesResponse.data.occupancy ?? {});
        }
        if (summaryResponse.ok && summaryResponse.data) setSummary(summaryResponse.data);
        const failed = [stagesResponse, summaryResponse].filter((res) => !res.ok);
        setError(failed.length === 2 ? "Could not reach the monitoring service. Please refresh." : "");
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
  }, [refreshTick, currentUser?.userId]);

  const sortedStages = useMemo(() => [...stages].sort((a, b) => a.order - b.order), [stages]);
  const stageHealth = summary?.stageHealth ?? {};
  const rooms = summary?.rooms ?? [];

  const myEvents = useMemo(() => {
    const events = summary?.recentEvents ?? [];
    const mine = currentUser?.userId ? events.filter((e) => e.by === currentUser.userId) : events;
    return eventFilter === "ALL" ? mine : mine.filter((e) => e.type === eventFilter);
  }, [summary, currentUser, eventFilter]);

  const eventTypes = useMemo(() => {
    const present = new Set((summary?.recentEvents ?? []).filter((e) => !currentUser?.userId || e.by === currentUser.userId).map((e) => e.type));
    return ["ALL", ...Array.from(present).sort()];
  }, [summary, currentUser]);

  const mixRows = useMemo(() => {
    const mix = summary?.movementMixToday ?? [];
    const total = mix.reduce((sum, row) => sum + row.count, 0) || 1;
    return mix
      .map((row) => ({ ...row, style: MIX_STYLE[row.type] ?? { bar: "bg-tertiary", label: row.type, order: 99 } }))
      .sort((a, b) => a.style.order - b.style.order)
      .map((row) => ({ ...row, pct: Math.round((row.count / total) * 1000) / 10 }));
  }, [summary]);

  const hourly = useMemo(() => {
    const counts = new Array(24).fill(0);
    for (const row of summary?.hourlyMovements ?? []) {
      const hour = new Date(row.hour).getUTCHours();
      counts[hour] += row.count;
    }
    return counts;
  }, [summary]);
  const hourlyMax = Math.max(1, ...hourly);
  const hourlyTotal = hourly.reduce((a, b) => a + b, 0);
  const peakHour = hourly.indexOf(Math.max(...hourly));
  const currentUtcHour = new Date(now).getUTCHours();

  const pieData = useMemo(() => {
    const bucket = summary?.holdClockBuckets?.[timeframe] ?? { OK: 0, WARNING: 0, EXCEEDED: 0, total: 0 };
    return {
      total: bucket.total,
      exceeded: bucket.EXCEEDED,
      warning: bucket.WARNING,
      normal: bucket.OK,
    };
  }, [summary, timeframe]);

  const pieSlices = useMemo(() => {
    const cx = 230, cy = 155, r = 98, explode = 9;
    const slices = [
      { val: pieData.exceeded, color: PIE_COLORS.EXCEEDED, label: `${pieData.exceeded.toLocaleString()} clocks` },
      { val: pieData.warning, color: PIE_COLORS.WARNING, label: `${pieData.warning.toLocaleString()} clocks` },
      { val: pieData.normal, color: PIE_COLORS.OK, label: `${pieData.normal.toLocaleString()} clocks` },
    ].filter((s) => s.val > 0);
    if (pieData.total === 0) return { paths: [], callouts: [] };
    let angle = 0;
    const paths: React.ReactNode[] = [];
    const callouts: React.ReactNode[] = [];
    for (const s of slices) {
      const sweep = (s.val / pieData.total) * 360;
      const startAngle = angle;
      const endAngle = angle + sweep;
      const midAngle = startAngle + sweep / 2;
      angle = endAngle;
      const offset = polarToXY(0, 0, explode, midAngle);
      const wcx = cx + offset.x;
      const wcy = cy + offset.y;
      const pEdge = polarToXY(wcx, wcy, r - 2, midAngle);
      const pElbow = polarToXY(wcx, wcy, r + 10, midAngle);
      const isRight = Math.sin((midAngle * Math.PI) / 180) >= 0;
      const endX = isRight ? pElbow.x + 8 : pElbow.x - 8;
      const textX = isRight ? endX + 4 : endX - 4;
      paths.push(
        <path key={s.color} d={wedgePath(wcx, wcy, r, startAngle, endAngle)} fill={s.color} stroke="#ffffff" strokeWidth={2.5} />,
      );
      callouts.push(
        <g key={`c-${s.color}`}>
          <circle cx={pEdge.x} cy={pEdge.y} r={3.5} fill="#ffffff" stroke={s.color} strokeWidth={1.5} />
          <polyline
            points={`${pEdge.x.toFixed(1)},${pEdge.y.toFixed(1)} ${pElbow.x.toFixed(1)},${pElbow.y.toFixed(1)} ${endX.toFixed(1)},${pElbow.y.toFixed(1)}`}
            fill="none" stroke={s.color} strokeWidth={1.75}
          />
          <text
            x={textX} y={pElbow.y + 5} textAnchor={isRight ? "start" : "end"}
            fill={s.color} fontFamily="ui-monospace, monospace" fontSize={15.5} fontWeight={600}
          >
            {s.label}
          </text>
        </g>,
      );
    }
    return { paths, callouts };
  }, [pieData]);

  return (
    <AppLayout>
      <div className="flex w-full flex-col gap-4 pb-12">
        {/* ── Header ─────────────────────────────────────────── */}
        <div className="flex flex-wrap items-end justify-between gap-3 pt-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-headline-lg text-headline-lg font-semibold tracking-tight text-on-surface">
                Initiator Console
              </h1>
              <span className="flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-label-sm text-[11px] font-semibold uppercase tracking-wider text-emerald-800">
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full motion-safe:animate-ping rounded-full bg-emerald-500 opacity-75" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
                </span>
                Live
              </span>
            </div>
            <p className="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">
              {currentUser ? `${currentUser.fullName} · ` : ""}floor status, rooms and your event log.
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
          <p role="alert" className="rounded-lg bg-error-container/50 p-3 text-sm text-on-error-container">
            {error}
          </p>
        )}
        {loading && <p className="text-sm text-on-surface-variant">Loading console…</p>}

        {/* ── 0. Quick scan ──────────────────────────────────── */}
        <ScanBar stages={stages} />

        {/* ── 1. 3D room occupancy + hold-clock pie ──────────── */}
        <section className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-12">
          <IsoRoomView rooms={rooms} totalTrays={summary?.totals.trays ?? 0} />
          <HoldClockPie
            timeframe={timeframe}
            onTimeframe={setTimeframe}
            data={pieData}
            slices={pieSlices}
          />
        </section>

        {/* ── 2. Workflow stage occupancy strip ──────────────── */}
        <section className="rounded-lg border border-outline-variant/60 bg-surface-container-lowest p-4 shadow-sm">
          <header className="mb-3 flex items-center justify-between">
            <h2 className="font-headline-md text-headline-md font-semibold text-on-surface">
              Workflow Stage Occupancy
            </h2>
            <span className="font-headline-md text-headline-md tabular-nums text-on-surface-variant">
              {summary?.totals.trays ?? 0} trays total
            </span>
          </header>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
            {sortedStages.map((stage) => {
              const count = occupancy[stage.id] ?? 0;
              const level = stageHealth[stage.id] ?? "OK";
              const isCorridor = stage.kind === "CORRIDOR";
              return (
                <div
                  key={stage.id}
                  className={`flex min-h-[104px] flex-col justify-between gap-1.5 rounded-md border-2 bg-surface-container-low p-3 ${
                    isCorridor ? "border-dashed border-teal-400" : LEVEL_BORDER[level]
                  } ${count === 0 ? "opacity-60" : ""}`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className={`font-label-lg text-label-lg text-label-lg ${isCorridor ? "text-teal-700" : LEVEL_TEXT[level]}`}>
                      {String(stage.order).padStart(2, "0")} · {KIND_ABBR[stage.kind] ?? stage.kind}
                    </span>
                    {level === "EXCEEDED" && (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-error font-mono text-[10px] font-bold text-on-error">!</span>
                    )}
                    {level === "WARNING" && (
                      <span className="h-2 w-2 rounded-full bg-[#B45309]" title="Near hold limit" />
                    )}
                  </div>
                  <p className="font-headline-sm text-headline-sm leading-tight text-on-surface">{stage.name}</p>
                  <span className={`font-headline-md text-headline-md tabular-nums ${count > 0 ? "text-on-surface" : "text-outline"}`}>
                    {count}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* ── 3. Hourly movements + movement mix ─────────────── */}
        <section className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-12">
          <article className="rounded-lg border border-outline-variant/60 bg-surface-container-lowest p-4 shadow-sm xl:col-span-7">
            <header className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h2 className="font-headline-md text-headline-md font-semibold text-on-surface">Hourly Movements</h2>
                <p className="font-body-sm text-body-sm text-on-surface-variant">
                  UTC activity today · Peak {hourly[peakHour] ?? 0} at {pad2(peakHour)}:00
                </p>
              </div>
              <span className="font-headline-md text-headline-md tabular-nums text-primary">{hourlyTotal.toLocaleString()} total</span>
            </header>
            <div className="flex h-36 items-end gap-1 pt-2">
              {hourly.map((count, hour) => {
                const height = count > 0 ? Math.max(4, Math.round((count / hourlyMax) * 84)) : 2;
                const isPeak = count === hourlyMax && count > 0;
                const isNow = hour === currentUtcHour;
                return (
                  <div key={hour} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${pad2(hour)}:00 UTC — ${count} movements`}>
                    <span className={`font-mono text-[9px] tabular-nums ${isPeak ? "text-primary" : "text-on-surface-variant"}`}>
                      {count > 0 ? count.toLocaleString() : ""}
                    </span>
                    <div
                      className={`w-full rounded-t ${isPeak ? "bg-primary" : isNow ? "bg-secondary" : "bg-secondary-container"}`}
                      style={{ height: `${height}px` }}
                    />
                    <span className={`font-mono text-[9px] tabular-nums ${isNow ? "font-bold text-primary" : "text-on-surface-variant"}`}>
                      {hour % 3 === 0 ? `${pad2(hour)}:00` : ""}
                    </span>
                  </div>
                );
              })}
            </div>
          </article>

          <article className="rounded-lg border border-outline-variant/60 bg-surface-container-lowest p-4 shadow-sm xl:col-span-5">
            <header className="mb-3">
              <h2 className="font-headline-md text-headline-md font-semibold text-on-surface">Movement Mix Today</h2>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                Distribution across {hourlyTotal.toLocaleString()} events
              </p>
            </header>
            <div className="flex flex-col gap-2.5">
              {mixRows.map((row) => (
                <div key={row.type} className="flex items-center gap-3">
                  <span className="w-24 shrink-0 font-label-sm text-label-sm text-on-surface">{row.style.label}</span>
                  <div className="h-3 flex-1 overflow-hidden rounded-full bg-surface-container-high">
                    <div className={`h-full rounded-full ${row.style.bar}`} style={{ width: `${row.pct}%` }} />
                  </div>
                  <span className="w-14 shrink-0 text-right font-label-sm text-label-sm tabular-nums text-on-surface">
                    {row.count.toLocaleString()}
                  </span>
                </div>
              ))}
              {mixRows.length === 0 && <p className="text-sm text-on-surface-variant">No movements yet today.</p>}
            </div>
          </article>
        </section>

        {/* ── 4. My movement & event log ─────────────────────── */}
        <section className="rounded-lg border border-outline-variant/60 bg-surface-container-lowest shadow-sm">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-outline-variant/50 px-4 py-3">
            <div>
              <h2 className="font-headline-md text-headline-md font-semibold text-on-surface">
                Movement &amp; Event Log{currentUser ? ` — ${currentUser.fullName}` : ""}
              </h2>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                <span className="tabular-nums">{myEvents.length}</span> recent movement{myEvents.length === 1 ? "" : "s"} recorded by you
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter events">
              {eventTypes.map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setEventFilter(type)}
                  className={`rounded-full px-3.5 py-1.5 font-label-lg text-label-lg transition-colors ${
                    eventFilter === type
                      ? "bg-primary text-on-primary"
                      : "border border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container-low"
                  }`}
                >
                  {type === "ALL" ? "All" : type}
                </button>
              ))}
            </div>
          </header>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left">
              <thead className="border-b border-outline-variant bg-surface-container-low">
                <tr>
                  {["Time", "Tray / Batch", "Event", "Transition", "Location", "Remarks"].map((h) => (
                    <th key={h} scope="col" className="px-4 py-2.5 font-label-lg text-label-lg uppercase text-on-surface-variant">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/60">
                {myEvents.map((ev) => (
                  <tr key={ev.id} className="transition-colors hover:bg-surface-container-low">
                    <td className="whitespace-nowrap px-4 py-2.5 font-label-lg text-label-lg text-label-lg tabular-nums text-on-surface-variant">
                      {fmtClockTime(ev.at)}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="font-label-lg text-label-lg text-label-lg tabular-nums text-on-surface">
                        {ev.trayId ? ev.trayId.split("-tray-").pop() : "—"}
                      </span>
                      <span className="block text-[11px] text-on-surface-variant">
                        {ev.productName} · {ev.batchNo}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-label-lg text-label-lg ${EVENT_BADGE[ev.type] ?? "bg-surface-container text-on-surface-variant"}`}>
                        {ev.type}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-body-sm text-on-surface">{ev.transition || "—"}</td>
                    <td className="px-4 py-2.5 font-label-sm text-label-sm text-on-surface-variant">{ev.locationName || "—"}</td>
                    <td className="px-4 py-2.5 font-body-sm text-on-surface-variant">{ev.remarks || "—"}</td>
                  </tr>
                ))}
                {myEvents.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-sm text-on-surface-variant">
                      No movements recorded by you in the recent feed.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AppLayout>
  );
}

/* ── 0. Quick Tray Scan ─────────────────────────────────────────── */

function ScanBar({ stages }: { stages: WorkflowStage[] }) {
  const { currentUser } = useSession();
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    title: string;
    lines: Array<[string, string]>;
    href?: string;
  } | null>(null);
  const [notFound, setNotFound] = useState(false);
  const stageName = useMemo(() => {
    const map = new Map(stages.map((s) => [s.id, s.name]));
    return (id?: string) => (id ? map.get(id) ?? id : "—");
  }, [stages]);

  const showTray = async (trayId: string) => {
    const binderId = trayId.replace(/-tray-\d+$/i, "");
    const traceRes = await bindersClient.getBinderTrace(binderId);
    if (!traceRes.ok || !traceRes.data) return false;
    const tray = traceRes.data.trays.find((t) => t.id === trayId || t.barcode === trayId);
    if (!tray) return false;
    setResult({
      title: `Tray ${tray.trayNumber} · ${traceRes.data.binder.productName}`,
      lines: [
        ["Batch", traceRes.data.binder.batchNo],
        ["Lot", traceRes.data.binder.lotNo],
        ["Stage", stageName(tray.stageId)],
        ["Inspection", tray.inspectionStatus ?? "—"],
        ["Qty", tray.quantity !== undefined ? String(tray.quantity) : "—"],
      ],
      href: `/binders/detail?binder=${encodeURIComponent(binderId)}&tray=${encodeURIComponent(tray.id)}`,
    });
    return true;
  };

  const lookup = async (raw: string) => {
    const code = raw.trim();
    if (!code || busy) return;
    setBusy(true);
    setResult(null);
    setNotFound(false);
    setOpen(true);
    try {
      // 1) Real barcode allocation
      const resolved = await apiRequest<{ found: boolean; entityType?: string; entity?: Record<string, unknown>; details?: string }>(
        `/api/barcodes/resolve?code=${encodeURIComponent(code)}`,
      );
      if (resolved.ok && resolved.data?.found) {
        const entity = resolved.data.entity ?? {};
        const entityType = resolved.data.entityType;
        // TRAY barcode → show the same tray card as a raw tray id
        if (entityType === "TRAY" && typeof entity.id === "string" && /-tray-\d+$/i.test(entity.id)) {
          if (await showTray(entity.id)) return;
        }
        const binderId = (entity.binderId as string) ?? (entity.binder as { id?: string } | undefined)?.id;
        setResult({
          title: resolved.data.details ?? entityType ?? "Resolved",
          lines: [
            ["Type", entityType ?? "—"],
            ["Code", String(entity.barcode ?? entity.code ?? code)],
            ...(entity.productName ? [["Product", String(entity.productName)]] : []),
            ...(entity.batchNo ? [["Batch", String(entity.batchNo)]] : []),
          ].filter(([, v]) => v) as Array<[string, string]>,
          href: binderId ? `/binders/detail?binder=${encodeURIComponent(binderId)}` : undefined,
        });
        return;
      }
      // 2) Raw tray id fallback: "<binderId>-tray-NNNN"
      if (/^(.*-tray-\d+)$/i.test(code) && (await showTray(code))) return;
      // 3) Batch number / binder id
      const bindersRes = await bindersClient.getBinders();
      if (bindersRes.ok && bindersRes.data) {
        const binder = bindersRes.data.find(
          (b) => b.id === code || b.batchNo?.toLowerCase() === code.toLowerCase(),
        );
        if (binder) {
          setResult({
            title: `${binder.productName} · ${binder.batchNo}`,
            lines: [
              ["Batch", binder.batchNo],
              ["Lot", binder.lotNo],
              ["Product", binder.productName],
              ["Trays", String(binder.trayCount ?? binder.issuedTrayCount ?? "—")],
            ],
            href: `/binders/detail?binder=${encodeURIComponent(binder.id)}`,
          });
          return;
        }
      }
      setNotFound(true);
    } catch (err) {
      console.error("Scan lookup failed:", err);
      setNotFound(true);
    } finally {
      setBusy(false);
    }
  };

  const scan = () => void lookup(value);

  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-outline-variant/60 bg-surface-container-lowest p-4 shadow-sm">
      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-primary text-on-primary shadow-sm">
          <span className="material-symbols-outlined text-headline-md">qr_code_scanner</span>
        </div>
        <div>
          <h2 className="font-headline-md text-headline-md text-on-surface">Quick Tray Scan</h2>
          <p className="font-body-sm text-body-sm text-on-surface-variant">
            Scan a tray or batch label for instant stage lookup
            {currentUser ? ` · ${currentUser.fullName}` : ""}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex w-full items-center gap-2 rounded-md border border-outline-variant bg-surface-container-low px-3 py-2 sm:w-auto">
          <span className="material-symbols-outlined text-[18px] text-on-surface-variant">barcode</span>
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void scan()}
            placeholder="Tray or Batch ID"
            aria-label="Tray or Batch ID"
            className="w-full border-0 bg-transparent p-0 font-label-lg text-label-lg text-label-lg text-on-surface placeholder:text-on-surface-variant focus:ring-0 sm:w-56"
          />
        </div>
        <button
          type="button"
          onClick={() => { setOpen(true); setResult(null); setNotFound(false); }}
          className="inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 font-label-lg text-label-lg text-on-primary shadow-sm transition-colors hover:bg-primary-container"
        >
          <span className="material-symbols-outlined text-[18px]">qr_code_scanner</span>
          Scan
        </button>
      </div>

      {open && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-inverse-surface/40 p-4" role="dialog" aria-modal="true">
          <div className="flex w-full max-w-md flex-col gap-4 rounded-md border border-outline-variant bg-surface-container-lowest p-6 shadow-lg">
            <header className="flex items-center justify-between">
              <h3 className="font-headline-md text-headline-md text-on-surface">Scan Tray or Batch</h3>
              <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="flex h-8 w-8 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container-low">
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </header>
            {result ? (
              <div className="flex flex-col gap-2 rounded-md border border-outline-variant bg-surface-container-low p-4">
                <p className="font-headline-sm text-headline-sm text-on-surface">{result.title}</p>
                {result.lines.map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3 text-sm">
                    <span className="text-on-surface-variant">{k}</span>
                    <span className="font-label-sm text-label-sm text-on-surface">{v}</span>
                  </div>
                ))}
                {result.href && (
                  <Link href={result.href} onClick={() => setOpen(false)} className="mt-1 text-sm font-semibold text-primary hover:underline">
                    Open batch record →
                  </Link>
                )}
              </div>
            ) : notFound ? (
              <p className="rounded-md border border-error-container bg-error-container/40 p-3 text-sm text-on-error-container">
                No tray or batch found for “{value}”. Check the code and try again.
              </p>
            ) : (
              <ScanCamera
                onCode={(code) => {
                  setValue(code);
                  void lookup(code);
                }}
              />
            )}
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className="rounded border border-outline-variant px-4 py-2 font-label-lg text-label-lg text-on-surface hover:bg-surface-container-low">
                Close
              </button>
              {!result && (
                <button type="button" onClick={() => void scan()} disabled={busy || !value.trim()} className="rounded bg-primary px-4 py-2 font-label-lg text-label-lg text-on-primary hover:bg-primary-container disabled:opacity-50">
                  {busy ? "Looking up…" : "Scan"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

/* Live camera scanner for the Quick Tray Scan modal — same ZXing reader
   as the Scan & Lookup page. Stops itself on first decode or unmount. */
function ScanCamera({ onCode }: { onCode: (code: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const finishedRef = useRef(false);
  const [status, setStatus] = useState<"idle" | "starting" | "scanning">("idle");
  const [error, setError] = useState("");

  const stop = () => {
    controlsRef.current?.stop();
    controlsRef.current = null;
    const stream = videoRef.current?.srcObject as MediaStream | null;
    stream?.getTracks().forEach((track) => track.stop());
    if (videoRef.current) videoRef.current.srcObject = null;
    setStatus("idle");
  };

  useEffect(() => stop, []);

  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Camera scanning requires camera access on HTTPS or localhost. Type the code manually instead.");
      return;
    }
    if (!videoRef.current) return;
    setError("");
    finishedRef.current = false;
    setStatus("starting");
    try {
      const reader = new BrowserQRCodeReader();
      const controls = await reader.decodeFromVideoDevice(
        undefined,
        videoRef.current,
        (result, scanError, callbackControls) => {
          if (result && !finishedRef.current) {
            finishedRef.current = true;
            callbackControls.stop();
            controlsRef.current = null;
            const code = result.getText().trim();
            setStatus("idle");
            onCode(code);
            return;
          }
          const expected =
            scanError instanceof NotFoundException ||
            scanError instanceof ChecksumException ||
            scanError instanceof FormatException;
          if (scanError && !expected && !finishedRef.current) {
            finishedRef.current = true;
            callbackControls.stop();
            controlsRef.current = null;
            setStatus("idle");
            setError("Camera scanning stopped unexpectedly. Check camera permission and try again.");
          }
        },
      );
      if (finishedRef.current) {
        controls.stop();
      } else {
        controlsRef.current = controls;
        setStatus("scanning");
      }
    } catch (cameraError) {
      console.error("Could not start camera scanner:", cameraError);
      stop();
      const detail = cameraError instanceof Error ? cameraError.message : "Camera access was denied or unavailable.";
      setError(`Could not start the camera: ${detail}`);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="relative h-52 overflow-hidden rounded-md border-2 border-dashed border-primary bg-surface-container-low">
        <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
        {status === "idle" && !error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center">
            <span className="material-symbols-outlined text-5xl text-primary">qr_code_scanner</span>
            <p className="font-headline-sm text-headline-sm text-on-surface">Align tray barcode inside frame</p>
            <p className="font-body-sm text-body-sm text-on-surface-variant">Instant stage &amp; hold-clock lookup</p>
          </div>
        )}
        {status === "starting" && (
          <div className="absolute inset-0 flex items-center justify-center bg-surface-container-low/80">
            <p className="font-body-sm text-body-sm text-on-surface-variant">Starting camera…</p>
          </div>
        )}
      </div>
      {error ? (
        <p className="rounded-md border border-error-container bg-error-container/40 p-3 text-sm text-on-error-container">{error}</p>
      ) : (
        <button
          type="button"
          onClick={status === "scanning" ? stop : start}
          className="inline-flex items-center justify-center gap-2 self-center rounded-md border border-outline-variant bg-surface-container-lowest px-4 py-2 font-label-lg text-label-lg text-on-surface transition-colors hover:bg-surface-container-low"
        >
          <span className="material-symbols-outlined text-[18px]">{status === "scanning" ? "stop_circle" : "photo_camera"}</span>
          {status === "scanning" ? "Stop camera" : "Start camera"}
        </button>
      )}
    </div>
  );
}


/* ── 1a. 3D isometric room occupancy ────────────────────────────── */

function IsoRoomView({ rooms, totalTrays }: { rooms: DashboardSummary["rooms"]; totalTrays: number }) {
  const floorRef = useRef<HTMLDivElement>(null);
  const [cam, setCam] = useState({ rotX: 42, rotZ: -20, panX: 0, panY: -14, scale: 0.95 });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef({ x: 0, y: 0 });
  const [callout, setCallout] = useState<string | null>(null);

  const applyCam = (next: Partial<typeof cam>) => setCam((c) => ({ ...c, ...next }));

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    setDragging(true);
    dragRef.current = { x: e.clientX, y: e.clientY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    dragRef.current = { x: e.clientX, y: e.clientY };
    setCam((c) => ({
      ...c,
      panX: Math.max(-160, Math.min(160, c.panX + dx * 0.7)),
      panY: Math.max(-100, Math.min(100, c.panY + dy * 0.7)),
    }));
  };
  const onPointerUp = () => setDragging(false);

  const camBtn = (active: boolean) =>
    `rounded-full px-3 py-1.5 font-label-lg text-label-lg transition-colors ${
      active ? "bg-primary text-on-primary shadow-sm" : "border border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container-low"
    }`;

  return (
    <article className="flex flex-col gap-4 rounded-lg border border-outline-variant/60 bg-surface-container-lowest p-5 shadow-sm xl:col-span-7">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-headline-md text-headline-md font-semibold text-on-surface">Live Room Occupancy</h2>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            {([["OK", "Normal"], ["WARNING", "Near Limit"], ["EXCEEDED", "Over Limit"]] as Array<[Level, string]>).map(([lvl, label]) => (
              <span key={lvl} className="inline-flex items-center gap-1.5 font-body-sm text-body-sm text-on-surface-variant">
                <span className={`h-3 w-3 rounded-full border-2 ${lvl === "OK" ? "border-primary" : lvl === "WARNING" ? "border-[#B45309]" : "border-error"}`} />
                {label}
              </span>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-1" role="group" aria-label="3D view controls">
          <button type="button" className={camBtn(cam.rotX === 42)} onClick={() => applyCam({ rotX: 42, rotZ: -20, panX: 0, panY: -14, scale: 0.95 })}>Isometric</button>
          <button type="button" className={camBtn(cam.rotX === 0)} onClick={() => applyCam({ rotX: 0, rotZ: 0, panX: 0, panY: -6, scale: 0.92 })}>Top-Down</button>
          <button type="button" className={camBtn(false)} onClick={() => applyCam({ rotX: 42, rotZ: -20, panX: 0, panY: -14, scale: 0.95 })}>Reset</button>
        </div>
      </header>

      <div
        className="relative flex min-h-[400px] items-center justify-center overflow-hidden rounded-md border border-outline-variant bg-surface-container-low sm:min-h-[420px]"
        style={{ perspective: "1200px", cursor: dragging ? "grabbing" : "grab", userSelect: "none", touchAction: "none" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div
          ref={floorRef}
          className="relative grid w-full max-w-[680px] grid-cols-2 gap-3 p-3 sm:grid-cols-4 sm:gap-6 sm:p-4"
          style={{
            transformStyle: "preserve-3d",
            transition: dragging ? "none" : "transform 180ms cubic-bezier(0.2,0,0,1)",
            transform: `rotateX(${cam.rotX}deg) rotateZ(${cam.rotZ}deg) translate3d(${cam.panX}px, ${cam.panY}px, 0) scale(${cam.scale})`,
          }}
        >
          {rooms.map((room) => (
            <button
              key={room.key}
              type="button"
              onClick={() => setCallout(`${room.label}: ${room.count} tray${room.count === 1 ? "" : "s"} · ${room.level === "OK" ? "Normal" : room.level === "WARNING" ? "Near limit" : "Over limit"}`)}
              className={`iso-block relative z-10 flex h-24 flex-col justify-between rounded-md border-2 bg-surface-container-lowest p-3 text-left shadow-md transition-transform duration-200 sm:h-28 ${LEVEL_BORDER[room.level]}`}
              style={{ transform: "translateZ(8px)", transformStyle: "preserve-3d" }}
            >
              <span className="font-label-sm text-label-sm text-on-surface-variant">
                {room.key.startsWith("loc:") ? "CR" : "ZONE"}
              </span>
              <div>
                <p className="font-headline-sm text-headline-sm leading-tight text-on-surface">{room.label}</p>
                <p className="font-label-sm text-label-sm tabular-nums text-on-surface-variant">{room.count} trays</p>
              </div>
              {room.level === "EXCEEDED" && (
                <span className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-error font-mono text-[10px] font-bold text-on-error">!</span>
              )}
            </button>
          ))}
          {rooms.length === 0 && (
            <p className="col-span-full self-center text-sm text-on-surface-variant">No trays on the floor yet.</p>
          )}
        </div>
        <div className="pointer-events-none absolute bottom-2 left-3 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-on-surface-variant">
          <span className="material-symbols-outlined text-[14px]">open_with</span> drag to pan
        </div>
      </div>

      <div className="flex items-center justify-between rounded-md border border-outline-variant bg-surface-container-low px-3 py-2">
        <span className="font-label-lg text-label-lg text-label-lg text-primary">3D PAN</span>
        <span className="font-body-sm text-body-sm text-on-surface-variant">
          {callout ?? `${rooms.length} zones · ${totalTrays} trays — click a zone for detail`}
        </span>
      </div>
    </article>
  );
}

/* ── 1b. Hold clocks exploded pie ──────────────────────────────── */

function HoldClockPie({
  timeframe,
  onTimeframe,
  data,
  slices,
}: {
  timeframe: Timeframe;
  onTimeframe: (tf: Timeframe) => void;
  data: { total: number; exceeded: number; warning: number; normal: number };
  slices: { paths: React.ReactNode[]; callouts: React.ReactNode[] };
}) {
  return (
    <article className="flex flex-col justify-between gap-4 rounded-lg border border-outline-variant/60 bg-surface-container-lowest p-5 shadow-sm xl:col-span-5">
      <header className="flex flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="font-headline-md text-headline-md font-semibold text-on-surface">Hold Clocks</h2>
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              {data.total.toLocaleString()} clocks · {data.exceeded.toLocaleString()} exceeded
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-error-container px-3 py-1 font-label-lg text-label-lg tabular-nums text-on-error-container">
            {data.exceeded.toLocaleString()} EXCEEDED
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Hold clock timeframe">
          {(Object.keys(TIMEFRAME_LABEL) as Timeframe[]).map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => onTimeframe(tf)}
              className={`rounded-full px-3 py-1.5 font-label-lg text-label-lg transition-colors ${
                timeframe === tf ? "bg-primary text-on-primary shadow-sm" : "border border-outline-variant bg-surface-container-low text-on-surface-variant hover:bg-surface-container"
              }`}
            >
              {TIMEFRAME_LABEL[tf]}
            </button>
          ))}
        </div>
      </header>

      <div className="flex flex-col items-center gap-2 py-1">
        <svg className="h-[330px] w-full max-w-[460px] overflow-visible" viewBox="0 0 460 310" aria-label="Hold clocks pie chart">
          <g>{slices.paths}</g>
          <g>{slices.callouts}</g>
        </svg>
        <p className="font-headline-md text-headline-md tabular-nums text-on-surface">Total: {data.total.toLocaleString()} clocks</p>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-outline-variant pt-3">
        {([["EXCEEDED", "Exceeded", "bg-error"], ["WARNING", "Near limit", "bg-[#B45309]"], ["OK", "Within limit", "bg-primary"]] as const).map(([key, label, dot]) => (
          <span key={key} className="inline-flex items-center gap-2 font-body-sm text-[18px] text-on-surface">
            <span className={`h-3 w-3 rounded-full ${dot}`} />
            {label}
          </span>
        ))}
      </div>
    </article>
  );
}
