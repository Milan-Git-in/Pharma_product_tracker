"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import AppLayout from "@/components/layout/AppLayout";
import { useSession } from "@/services/session";
import { can } from "@/services/permission";
import { mastersClient } from "@/services/masters-client";
import { reportsClient, type ReportFilters, type ReportPerson, type ReportType } from "@/services/reports-client";
import { exportReportToPdf } from "@/services/export";
import { fmtDateTimeFull } from "@/services/format";
import type { Department, Location, Rack } from "@/domain/types";

type ReportCard = {
  type: ReportType;
  code: string;
  title: string;
  description: string;
  icon: string;
  permission: string;
};

const REPORTS: ReportCard[] = [
  {
    type: "cold-room-inventory",
    code: "RPT-CR-01",
    title: "Products in Cold Room",
    description: "Snapshot of trays currently held in cold-room storage with rack and location detail.",
    icon: "ac_unit",
    permission: "report.view",
  },
  {
    type: "movement-hold-time",
    code: "RPT-TM-04",
    title: "Product Movement & Hold-Time",
    description: "Movement events plus derived hold-clock status (WARNING / EXCEEDED) in the selected range.",
    icon: "hourglass_top",
    permission: "report.view",
  },
  {
    type: "batch",
    code: "RPT-BA-09",
    title: "Batch Report",
    description: "Full regulatory dossier for a binder: trays, signatures, and movement history.",
    icon: "assignment",
    permission: "report.view",
  },
  {
    type: "active-users",
    code: "RPT-AU-11",
    title: "Active User List",
    description: "Personnel directory with roles, groups, e-signature meanings, and last sign-in.",
    icon: "badge",
    permission: "report.active-users",
  },
  {
    type: "print-log",
    code: "RPT-PL-02",
    title: "Print / Export Log",
    description: "Audit trail of every report rendered, exported, or printed under 21 CFR Part 11.",
    icon: "print",
    permission: "audit.view",
  },
];

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}
function daysAgoISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

function csvEscape(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function rowsToCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return "";
  const headers = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
  const lines = [headers.map(csvEscape).join(",")];
  for (const row of rows) {
    lines.push(headers.map((h) => csvEscape(row[h])).join(","));
  }
  return lines.join("\n");
}

export default function ReportsHubPage() {
  const { currentUser } = useSession();
  const [departments, setDepartments] = useState<Department[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [racks, setRacks] = useState<Rack[]>([]);
  const [persons, setPersons] = useState<ReportPerson[]>([]);
  const [filters, setFilters] = useState<ReportFilters>({
    from: daysAgoISO(7),
    to: todayISO(),
  });
  const [binderId, setBinderId] = useState("");
  const [selected, setSelected] = useState<ReportCard | null>(null);
  const [report, setReport] = useState<Record<string, unknown> | null>(null);
  const [section, setSection] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    mastersClient.getMasters().then((res) => {
      if (cancelled || !res.ok || !res.data) return;
      setDepartments(res.data.departments ?? []);
      setLocations((res.data.locations ?? []) as Location[]);
      setRacks((res.data.racks ?? []) as Rack[]);
    });
    reportsClient.getPersons().then((res) => {
      if (cancelled || !res.ok || !res.data) return;
      setPersons(res.data.persons ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const visibleReports = useMemo(
    () => REPORTS.filter((r) => currentUser && can(currentUser, r.permission)),
    [currentUser],
  );

  const runReport = useCallback(
    async (card: ReportCard, fmt?: "SCREEN" | "CSV" | "PDF") => {
      if (!currentUser || loading) return;
      setSelected(card);
      setSection("");
      setLoading(true);
      setError("");
      setReport(null);
      const effective: ReportFilters = {
        ...filters,
        ...(card.type === "batch" ? { binderId } : {}),
      };
      const res = await reportsClient.getReport<Record<string, unknown>>(card.type, effective);
      setLoading(false);
      if (!res.ok || !res.data) {
        setError(res.error?.message || "Report generation failed.");
        return;
      }
      setReport(res.data);
      setGeneratedAt((res.data.generatedAt as string) ?? new Date().toISOString());
      // SPEC R5/R9: record the report render in the audit chain.
      void reportsClient.logPrint(card.type, fmt ?? "SCREEN", effective, res.data.checksum);
    },
    [binderId, currentUser, filters, loading],
  );

  /** Tabular sections present in the current report payload, in display order. */
  const sections = useMemo(() => {
    if (!report) return [] as { key: string; label: string; rows: Record<string, unknown>[] }[];
    const data = report as Record<string, unknown>;
    const defs: { key: string; label: string }[] = [
      { key: "clocks", label: "Hold-Time Clocks" },
      { key: "rows", label: "Rows" },
      { key: "events", label: "Movement Events" },
      { key: "trays", label: "Trays" },
      { key: "signatures", label: "Signatures" },
    ];
    return defs
      .filter((d) => Array.isArray(data[d.key]) && (data[d.key] as unknown[]).length > 0)
      .map((d) => ({
        ...d,
        rows: data[d.key] as Record<string, unknown>[],
      }));
  }, [report]);

  const activeSection = sections.find((s) => s.key === section) ?? sections[0] ?? null;

  const previewRows = activeSection?.rows ?? [];

  const previewColumns = useMemo(() => {
    const cols = new Set<string>();
    previewRows.slice(0, 50).forEach((row) => Object.keys(row).forEach((k) => cols.add(k)));
    return Array.from(cols).slice(0, 8);
  }, [previewRows]);

  const exportCsv = useCallback(async () => {
    if (!selected || !report || !activeSection) return;
    const csv = rowsToCsv(activeSection.rows);
    if (!csv) {
      setError("This section has no tabular rows to export.");
      return;
    }
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${selected.type}-${activeSection.key}-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    void reportsClient.logPrint(selected.type, "CSV", filters, (report.checksum as string) ?? undefined);
  }, [activeSection, filters, report, selected]);

  const exportPdf = useCallback(async () => {
    if (!selected || !report || !activeSection || !currentUser) return;
    const columns = previewColumns.length > 0
      ? previewColumns
      : Array.from(new Set(activeSection.rows.flatMap((r) => Object.keys(r)))).slice(0, 12);
    await exportReportToPdf({
      title: selected.title,
      code: selected.code,
      columns,
      rows: activeSection.rows,
      filters: {
        from: filters.from,
        to: filters.to,
        departmentId: filters.departmentId,
        userId: filters.userId,
        locationId: filters.locationId,
        rackId: filters.rackId,
        binderId: filters.binderId,
        section: activeSection.label,
      },
      checksum: report.checksum as string | undefined,
      generatedAt: generatedAt ?? undefined,
      printedBy: {
        userId: currentUser.userId,
        fullName: currentUser.fullName,
      },
      filename: `${selected.type}-${activeSection.key}-${todayISO()}.pdf`,
    });
    void reportsClient.logPrint(selected.type, "PDF", filters, (report.checksum as string) ?? undefined);
  }, [activeSection, currentUser, filters, generatedAt, previewColumns, report, selected]);

  const totals = report
    ? ((report as Record<string, unknown>).totals as Record<string, unknown> | null | undefined)
    : null;

  return (
    <AppLayout>
      <div className="flex flex-col w-full">
{/*  Page Header  */}
<div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-space-md mb-margin pb-space-md border-b border-outline-variant">
<div className="flex flex-col gap-space-xs">
<div className="flex flex-wrap items-center gap-space-sm">
<h1 className="font-headline-lg text-headline-lg text-on-surface font-bold tracking-tight">Reports Hub</h1>
<div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-surface-container-high border border-outline-variant">
<span className="w-1.5 h-1.5 rounded-full bg-secondary"></span>
<span className="font-label-sm text-label-sm text-primary-container font-semibold uppercase tracking-wider">21 CFR §11.10(b) Validated Query Engine</span>
</div>
</div>
<p className="font-body-md text-body-md text-on-surface-variant max-w-3xl">
        Generate, inspect, and export auditable cold chain compliance registries, hold-time logs, and batch release documentation with full cryptographic traceability.
      </p>
</div>
</div>
{/*  Main Content Grid  */}
<div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-start">
{/*  Left Filter Panel  */}
<aside className="xl:col-span-4 2xl:col-span-3 bg-surface-container-lowest rounded-lg border border-outline-variant p-space-md shadow-sm">
<div className="flex items-center justify-between pb-space-sm border-b border-outline-variant mb-space-md">
<div className="flex items-center gap-space-xs">
<span className="material-symbols-outlined text-primary-container text-[20px]">tune</span>
<span className="font-headline-sm text-headline-sm text-on-surface font-semibold">Report Query Filters</span>
</div>
<button
  className="font-label-sm text-label-sm text-secondary hover:text-primary-container font-semibold flex items-center gap-0.5 min-h-[44px] px-1"
  onClick={() => {
    setFilters({ from: daysAgoISO(7), to: todayISO() });
    setBinderId("");
  }}
  type="button"
>
<span className="material-symbols-outlined text-[14px]">restart_alt</span>
          Reset
        </button>
</div>
<div className="space-y-space-md">
{/*  Date Range  */}
<div className="space-y-space-xs">
<label className="font-caption text-caption text-on-surface-variant font-bold uppercase tracking-wider block">Date Boundary (UTC)</label>
<div className="grid grid-cols-2 gap-space-sm">
<input
  className="min-h-[36px] px-space-sm rounded bg-surface-container-lowest border border-outline-variant font-label-md text-label-md text-on-surface focus:outline-none focus:ring-1 focus:ring-primary-container"
  onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))}
  type="date"
  value={filters.from ?? ""}
/>
<input
  className="min-h-[36px] px-space-sm rounded bg-surface-container-lowest border border-outline-variant font-label-md text-label-md text-on-surface focus:outline-none focus:ring-1 focus:ring-primary-container"
  onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))}
  type="date"
  value={filters.to ?? ""}
/>
</div>
<div className="flex gap-1">
{[["Today", 0], ["7 Days", 7], ["30 Days", 30]].map(([label, days]) => (
<button
  className="flex-1 min-h-[32px] px-1 rounded bg-surface-container-low hover:bg-surface-container text-on-surface-variant font-caption text-caption font-semibold"
  key={label as string}
  onClick={() => setFilters({ from: daysAgoISO(days as number), to: todayISO() })}
  type="button"
>
            {label as string}
          </button>
))}
</div>
</div>
{/*  Department  */}
<div className="space-y-space-xs">
<label className="font-caption text-caption text-on-surface-variant font-bold uppercase tracking-wider block">Department</label>
<div className="relative">
<select
  className="w-full min-h-[38px] px-space-sm pr-8 rounded bg-surface-container-lowest border border-outline-variant font-body-sm text-body-sm text-on-surface appearance-none focus:outline-none focus:ring-1 focus:ring-primary-container cursor-pointer"
  onChange={(e) => setFilters((f) => ({ ...f, departmentId: e.target.value || undefined }))}
  value={filters.departmentId ?? ""}
>
<option value="">All Departments</option>
{departments.map((d) => (
<option key={d.id} value={d.id}>{d.name} ({d.code})</option>
))}
</select>
<span className="material-symbols-outlined text-outline text-[18px] absolute right-2.5 top-2.5 pointer-events-none">expand_more</span>
</div>
</div>
{/*  Location  */}
<div className="space-y-space-xs">
<label className="font-caption text-caption text-on-surface-variant font-bold uppercase tracking-wider block">Cold Room / Location</label>
<div className="relative">
<select
  className="w-full min-h-[38px] px-space-sm pr-8 rounded bg-surface-container-lowest border border-outline-variant font-body-sm text-body-sm text-on-surface appearance-none focus:outline-none focus:ring-1 focus:ring-primary-container cursor-pointer"
  onChange={(e) => setFilters((f) => ({ ...f, locationId: e.target.value || undefined }))}
  value={filters.locationId ?? ""}
>
<option value="">All Locations</option>
{locations.filter((l) => l.type === "COLD_ROOM").map((l) => (
<option key={l.id} value={l.id}>{l.name} ({l.code})</option>
))}
</select>
<span className="material-symbols-outlined text-outline text-[18px] absolute right-2.5 top-2.5 pointer-events-none">expand_more</span>
</div>
</div>
{/*  Person (operator)  */}
<div className="space-y-space-xs">
<label className="font-caption text-caption text-on-surface-variant font-bold uppercase tracking-wider block">Person / Operator</label>
<div className="relative">
<select
  className="w-full min-h-[38px] px-space-sm pr-8 rounded bg-surface-container-lowest border border-outline-variant font-body-sm text-body-sm text-on-surface appearance-none focus:outline-none focus:ring-1 focus:ring-primary-container cursor-pointer"
  onChange={(e) => setFilters((f) => ({ ...f, userId: e.target.value || undefined }))}
  value={filters.userId ?? ""}
>
<option value="">All Personnel</option>
{persons.map((p) => (
<option key={p.userId} value={p.userId}>{p.fullName} ({p.userId})</option>
))}
</select>
<span className="material-symbols-outlined text-outline text-[18px] absolute right-2.5 top-2.5 pointer-events-none">expand_more</span>
</div>
</div>
{/*  Rack  */}
<div className="space-y-space-xs">
<label className="font-caption text-caption text-on-surface-variant font-bold uppercase tracking-wider block">Rack</label>
<div className="relative">
<select
  className="w-full min-h-[38px] px-space-sm pr-8 rounded bg-surface-container-lowest border border-outline-variant font-body-sm text-body-sm text-on-surface appearance-none focus:outline-none focus:ring-1 focus:ring-primary-container cursor-pointer"
  onChange={(e) => setFilters((f) => ({ ...f, rackId: e.target.value || undefined }))}
  value={filters.rackId ?? ""}
>
<option value="">All Racks</option>
{racks.filter((r) => r.active).map((r) => (
<option key={r.id} value={r.id}>{r.code}</option>
))}
</select>
<span className="material-symbols-outlined text-outline text-[18px] absolute right-2.5 top-2.5 pointer-events-none">expand_more</span>
</div>
</div>
{/*  Binder ID (batch report)  */}
<div className="space-y-space-xs">
<label className="font-caption text-caption text-on-surface-variant font-bold uppercase tracking-wider block">Binder ID (Batch Report)</label>
<input
  className="w-full min-h-[38px] px-space-sm rounded bg-surface-container-lowest border border-outline-variant font-label-md text-label-md text-on-surface focus:outline-none focus:ring-1 focus:ring-primary-container"
  onChange={(e) => setBinderId(e.target.value.trim())}
  placeholder="e.g. bnd-…"
  value={binderId}
/>
</div>
</div>
</aside>
{/*  Right Main Area  */}
<div className="xl:col-span-8 2xl:col-span-9 flex flex-col gap-space-lg">
{/*  Report Cards  */}
<div>
<div className="flex items-center justify-between mb-space-sm">
<span className="font-caption text-caption text-on-surface-variant font-bold uppercase tracking-wider">Select Report Archetype</span>
<span className="font-label-sm text-label-sm text-outline">{visibleReports.length} Available Templates</span>
</div>
<div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-space-md">
{visibleReports.map((card) => {
  const active = selected?.type === card.type && report !== null;
  return (
<div
  className={`bg-surface-container-lowest rounded-lg p-space-md flex flex-col justify-between transition cursor-pointer shadow-sm group ${
    active ? "border-2 border-primary-container ring-1 ring-primary-container/20" : "border border-outline-variant hover:border-secondary"
  }`}
  key={card.type}
  onClick={() => void runReport(card)}
  role="button"
  tabIndex={0}
  onKeyDown={(e) => { if (e.key === "Enter") void runReport(card); }}
>
<div>
<div className="flex items-center justify-between mb-space-sm">
<div className={`w-9 h-9 rounded flex items-center justify-center transition-colors ${active ? "bg-primary-container text-on-primary" : "bg-surface-container-low text-primary-container group-hover:bg-primary-container group-hover:text-on-primary"}`}>
<span className="material-symbols-outlined text-[20px]">{card.icon}</span>
</div>
<span className="font-label-sm text-label-sm text-outline">{card.code}</span>
</div>
<h3 className="font-headline-sm text-headline-sm text-on-surface font-semibold mb-space-xs">{card.title}</h3>
<p className="font-body-sm text-body-sm text-on-surface-variant line-clamp-2">{card.description}</p>
{card.type === "batch" && (
<p className="font-caption text-caption text-amber-700 mt-1">Requires Binder ID in filters.</p>
)}
</div>
<div className="mt-space-md pt-space-sm border-t border-outline-variant">
<div className="font-label-sm text-label-sm text-primary-container font-semibold">
            {loading && selected?.type === card.type ? "Generating…" : active ? "Report loaded — see preview" : "Click to generate"}
          </div>
<div className="font-caption text-caption text-outline mt-0.5">
            {generatedAt && active ? `Generated: ${fmtDateTimeFull(new Date(generatedAt))}` : "Audit-logged on render"}
          </div>
</div>
</div>
  );
})}
</div>
</div>
{/*  Preview Panel  */}
<div className="bg-surface-container-lowest rounded-lg border border-outline-variant shadow-sm overflow-hidden flex flex-col">
{/*  Header Bar  */}
<div className="p-space-md border-b border-outline-variant flex flex-col lg:flex-row lg:items-center lg:justify-between gap-space-sm bg-surface-container-low">
<div className="flex flex-wrap items-center gap-space-sm">
<span className="material-symbols-outlined text-primary-container text-[22px]">description</span>
<div>
<div className="flex items-center gap-2">
<h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">
                {selected ? `${selected.title} — ${selected.code}` : "Report Preview"}
              </h2>
{report?.checksum ? (
<span className="px-2 py-0.5 rounded bg-secondary-container text-on-secondary-container font-label-sm text-label-sm font-semibold border border-secondary/20 font-mono">
                    SHA-256 {(report.checksum as string).slice(0, 12)}…
                  </span>
) : null}
</div>
<div className="font-caption text-caption text-on-surface-variant">
                {generatedAt ? `Generated ${fmtDateTimeFull(new Date(generatedAt))} UTC` : "Select a report archetype to generate"}
              </div>
</div>
</div>
{/*  Action Buttons  */}
<div className="flex flex-wrap items-center gap-space-xs">
<button
  className="min-h-[44px] px-3 rounded bg-surface-container-lowest border border-outline-variant hover:bg-surface-container text-on-surface font-body-sm text-body-sm font-medium transition-colors flex items-center gap-1.5 shadow-xs disabled:opacity-50"
  disabled={!report}
  onClick={() => window.print()}
  type="button"
>
<span className="material-symbols-outlined text-[18px]">print</span>
<span>Print</span>
</button>
<button
  className="min-h-[44px] px-3 rounded bg-surface-container-lowest border border-outline-variant hover:bg-surface-container text-on-surface font-body-sm text-body-sm font-medium transition-colors flex items-center gap-1.5 shadow-xs disabled:opacity-50"
  disabled={!report || previewRows.length === 0}
  onClick={() => void exportCsv()}
  type="button"
>
<span className="material-symbols-outlined text-[18px]">table_view</span>
<span>Export Data (CSV)</span>
</button>
<button
  className="min-h-[44px] px-3 rounded bg-surface-container-lowest border border-outline-variant hover:bg-surface-container text-on-surface font-body-sm text-body-sm font-medium transition-colors flex items-center gap-1.5 shadow-xs disabled:opacity-50"
  disabled={!report || !activeSection || activeSection.rows.length === 0}
  onClick={() => void exportPdf()}
  type="button"
>
<span className="material-symbols-outlined text-[18px]">picture_as_pdf</span>
<span>Export PDF</span>
</button>
</div>
</div>
{/*  Totals Strip  */}
{totals && typeof totals === "object" && (
<div className="px-space-md py-space-sm bg-surface-bright border-b border-outline-variant flex flex-wrap gap-space-md">
{Object.entries(totals).map(([key, value]) => (
<div key={key}>
<span className="font-caption text-caption text-outline uppercase tracking-wider block">{key.replace(/([A-Z])/g, " $1")}</span>
<span className="font-label-sm text-label-sm text-on-surface font-medium block">{String(value)}</span>
</div>
))}
{report?.truncated ? (
<div>
<span className="font-caption text-caption text-amber-700 uppercase tracking-wider block">Notice</span>
<span className="font-label-sm text-label-sm text-amber-800 font-medium block">Result truncated at row cap</span>
</div>
) : null}
</div>
)}
{/*  Error  */}
{error && (
<div className="px-space-md py-space-sm bg-error-container/40 text-on-error-container font-body-sm text-body-sm flex items-center gap-2">
<span className="material-symbols-outlined text-[18px]">error</span>
<span>{error}</span>
</div>
)}
{/*  Section Tabs  */}
{sections.length > 1 && (
<div className="px-space-md py-space-xs bg-surface-container-low border-b border-outline-variant flex flex-wrap gap-space-xs">
{sections.map((s) => (
<button
  className={`min-h-[32px] px-3 rounded font-label-sm text-label-sm font-semibold transition-colors ${
    activeSection?.key === s.key
      ? "bg-primary-container text-on-primary"
      : "bg-surface-container-lowest border border-outline-variant text-on-surface-variant hover:bg-surface-container"
  }`}
  key={s.key}
  onClick={() => setSection(s.key)}
  type="button"
>
{ s.label } <span className="opacity-70">({s.rows.length})</span>
</button>
))}
</div>
)}
{/*  Preview Table  */}
<div className="overflow-x-auto max-h-[480px] overflow-y-auto">
{loading ? (
<div className="p-space-xl text-center text-on-surface-variant font-body-sm">Generating report…</div>
) : !report ? (
<div className="p-space-xl text-center text-on-surface-variant font-body-sm">
            No report loaded. Click a report card to generate.
          </div>
) : previewRows.length === 0 ? (
<div className="p-space-xl text-center text-on-surface-variant font-body-sm">
            Report generated — no tabular rows in this result set. Check totals above.
          </div>
) : (
<table className="w-full text-left border-collapse font-body-sm text-body-sm">
<thead className="sticky top-0 bg-surface-container-low">
<tr className="text-on-surface-variant font-caption text-caption uppercase">
{previewColumns.map((col) => (
<th className="py-2 px-space-sm border-b border-outline-variant" key={col}>{col}</th>
))}
</tr>
</thead>
<tbody className="divide-y divide-surface-container-high/60">
{previewRows.slice(0, 200).map((row, idx) => (
<tr key={idx}>
{previewColumns.map((col) => {
  const value = row[col];
  const text = value === null || value === undefined ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return (
<td className="py-2 px-space-sm font-label-sm text-label-sm text-on-surface max-w-[220px] truncate" key={col} title={text}>
      {text}
    </td>
  );
})}
</tr>
))}
</tbody>
</table>
)}
</div>
<div className="px-space-md py-space-xs bg-surface-container-lowest flex items-center justify-between text-outline font-caption text-caption">
<span>Every render is recorded in the audit chain (REPORT_PRINTED).</span>
<span className="font-mono">{previewRows.length > 200 ? `Showing 200 of ${previewRows.length}` : `${previewRows.length} rows`}</span>
</div>
</div>
</div>
</div>
</div>

    </AppLayout>
  );
}
