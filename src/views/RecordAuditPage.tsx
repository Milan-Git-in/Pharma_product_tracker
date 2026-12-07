"use client";

import React, { useEffect, useMemo, useState } from "react";
import AppLayout from "@/components/layout/AppLayout";
import { AuditEntry } from "@/domain/types";
import { auditClient } from "@/services/audit-client";
import { bindersClient } from "@/services/binders-client";
import { useSession } from "@/services/session";
import { can } from "@/services/permission";
import { fmtDateTimeFull } from "@/services/format";
import { exportAuditToCsv, exportAuditToPdf } from "@/services/export";
import { useToast } from "@/components/ui/Toast";

const ENTITY_TYPES = [
  { value: "", label: "All record types" },
  { value: "BINDER", label: "Batches (binders)" },
  { value: "TRAY", label: "Trays" },
  { value: "DELIVERY", label: "Deliveries" },
  { value: "USER", label: "Users & access" },
  { value: "CONFIG", label: "System configuration" },
];

const fieldClass =
  "w-full h-10 px-3 bg-surface-container-low border border-outline-variant/60 rounded-lg text-xs font-body-md text-on-surface focus:outline-none focus:ring-2 focus:ring-primary";

function valuePreview(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  const str = typeof value === "string" ? value : JSON.stringify(value);
  return str.length > 80 ? `${str.slice(0, 77)}…` : str;
}

export default function RecordAuditPage() {
  const { currentUser } = useSession();
  const { showToast } = useToast();
  const hasView = can(currentUser, "audit.view");
  const hasExport = can(currentUser, "audit.export");

  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [productOptions, setProductOptions] = useState<string[]>([]);

  const [entityType, setEntityType] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [selectedUser, setSelectedUser] = useState("ALL");
  const [selectedProduct, setSelectedProduct] = useState("ALL");
  const [lotInput, setLotInput] = useState("");
  const [batchInput, setBatchInput] = useState("");
  const [search, setSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;

  const [userOptions, setUserOptions] = useState<Array<{ userId: string; fullName: string }>>([]);

  const load = async () => {
    setLoading(true);
    const res = await auditClient.getAuditLog({
      from: fromDate || undefined,
      to: toDate || undefined,
      user: selectedUser !== "ALL" ? selectedUser : undefined,
      product: selectedProduct !== "ALL" ? selectedProduct : undefined,
      lot: lotInput.trim() || undefined,
      batch: batchInput.trim() || undefined,
      entityType: entityType || undefined,
      sort: "desc",
    });
    setLoading(false);
    if (res.ok && res.data) setEntries(res.data);
    else showToast("error", "Failed to Load Record Audit", res.error?.message || "Request failed.");
  };

  useEffect(() => {
    if (!hasView) return;
    bindersClient.getBinders().then((res) => {
      if (!res.ok || !res.data) return;
      setProductOptions(Array.from(new Set(res.data.map((b) => b.productName).filter(Boolean))).sort());
    });
    auditClient.getAuditLog({}).then((res) => {
      if (!res.ok || !res.data) return;
      const seen = new Map<string, string>();
      for (const e of res.data) {
        if (e.userId && !seen.has(e.userId)) seen.set(e.userId, e.fullName || e.userId);
      }
      setUserOptions(Array.from(seen.entries()).map(([userId, fullName]) => ({ userId, fullName })).sort((a, b) => a.fullName.localeCompare(b.fullName)));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasView]);

  useEffect(() => {
    if (hasView) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasView, entityType, fromDate, toDate, selectedUser, selectedProduct, lotInput, batchInput]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) =>
      [e.action, e.entityType, e.entityId, e.field, e.fullName, e.userId, e.product, e.lotNo, e.batchNo, e.reason]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [entries, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(currentPage, totalPages);
  const rows = filtered.slice((page - 1) * pageSize, page * pageSize);

  const exportCsv = () => exportAuditToCsv(filtered, `Record_Audit_${new Date().toISOString().slice(0, 10)}.csv`);
  const exportPdf = async () => {
    await exportAuditToPdf(
      filtered,
      { view: "Record Audit", entityType: entityType || "All", product: selectedProduct, lot: lotInput, batch: batchInput, from: fromDate, to: toDate },
      currentUser,
      `Record_Audit_${new Date().toISOString().slice(0, 10)}.pdf`,
    );
  };

  if (!hasView) {
    return (
      <AppLayout>
        <div className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-8 text-sm text-on-surface-variant">
          You do not have permission to view the record audit.
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <div className="mx-auto max-w-[1400px] space-y-6 pb-10">
        <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-on-surface">Record Audit</h1>
            <p className="mt-1 text-sm text-on-surface-variant">
              Field-level change history for batches, trays, deliveries and configuration — who changed what, from what to what, and why.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setCurrentPage(1); }}
              placeholder="Search records, fields, reasons…"
              className={`${fieldClass} w-64`}
            />
            {hasExport && (
              <div className="flex gap-2">
                <button type="button" onClick={exportCsv} className="min-h-10 rounded-lg border border-outline-variant px-3 text-xs font-semibold text-on-surface">
                  Export CSV
                </button>
                <button type="button" onClick={() => void exportPdf()} className="min-h-10 rounded-lg bg-primary px-3 text-xs font-semibold text-on-primary">
                  Export PDF
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Filters */}
        <section className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-bold uppercase text-on-surface-variant">Record type</label>
              <select value={entityType} onChange={(e) => { setEntityType(e.target.value); setCurrentPage(1); }} className={fieldClass}>
                {ENTITY_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-bold uppercase text-on-surface-variant">From</label>
              <input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setCurrentPage(1); }} className={fieldClass} />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-bold uppercase text-on-surface-variant">To</label>
              <input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setCurrentPage(1); }} className={fieldClass} />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-bold uppercase text-on-surface-variant">Operator</label>
              <select value={selectedUser} onChange={(e) => { setSelectedUser(e.target.value); setCurrentPage(1); }} className={fieldClass}>
                <option value="ALL">All operators</option>
                {userOptions.map((u) => <option key={u.userId} value={u.userId}>{u.fullName}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-bold uppercase text-on-surface-variant">Product</label>
              <select value={selectedProduct} onChange={(e) => { setSelectedProduct(e.target.value); setCurrentPage(1); }} className={fieldClass}>
                <option value="ALL">All products</option>
                {productOptions.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold uppercase text-on-surface-variant">Lot</label>
                <input value={lotInput} onChange={(e) => { setLotInput(e.target.value); setCurrentPage(1); }} placeholder="LT-…" className={fieldClass} />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold uppercase text-on-surface-variant">Batch</label>
                <input value={batchInput} onChange={(e) => { setBatchInput(e.target.value); setCurrentPage(1); }} placeholder="B26…" className={fieldClass} />
              </div>
            </div>
          </div>
        </section>

        {/* Change table */}
        <section className="overflow-hidden rounded-xl border border-outline-variant/50 bg-surface-container-lowest">
          <div className="flex items-center justify-between border-b border-outline-variant/30 px-4 py-2.5 text-xs font-mono text-on-surface-variant">
            <span>{filtered.length} change record{filtered.length === 1 ? "" : "s"}{loading ? " · loading…" : ""}</span>
            <span>Seq #{rows[0]?.seq ?? "—"} → #{rows[rows.length - 1]?.seq ?? "—"}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-outline-variant/30 bg-surface-container-low text-[10px] font-bold uppercase tracking-wide text-on-surface-variant">
                  <th className="px-4 py-2.5">Time (UTC)</th>
                  <th className="px-3 py-2.5">Action</th>
                  <th className="px-3 py-2.5">Record</th>
                  <th className="px-3 py-2.5">Field</th>
                  <th className="px-3 py-2.5">Change</th>
                  <th className="px-3 py-2.5">By</th>
                  <th className="px-3 py-2.5">Reason</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.seq} className="border-b border-outline-variant/20 align-top hover:bg-surface-container-low/50">
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-on-surface-variant">{fmtDateTimeFull(e.at)}</td>
                    <td className="px-3 py-2.5">
                      <span className="rounded bg-secondary-container/60 px-1.5 py-0.5 font-mono text-[10px] font-bold text-on-secondary-container">
                        {e.action}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-on-surface">{e.entityType} · {e.entityId}</div>
                      <div className="text-[10px] text-on-surface-variant">
                        {[e.product, e.lotNo && `Lot ${e.lotNo}`, e.batchNo && `Batch ${e.batchNo}`].filter(Boolean).join(" · ")}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-on-surface">{e.field || "—"}</td>
                    <td className="max-w-[280px] px-3 py-2.5 font-mono text-[11px]">
                      {e.oldValue !== undefined || e.newValue !== undefined ? (
                        <span title={`${valuePreview(e.oldValue)} → ${valuePreview(e.newValue)}`}>
                          <span className="text-error line-through">{valuePreview(e.oldValue)}</span>
                          <span className="mx-1 text-outline">→</span>
                          <span className="text-emerald-700">{valuePreview(e.newValue)}</span>
                        </span>
                      ) : (
                        <span className="text-on-surface-variant">record event</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-on-surface">{e.fullName || e.userId}</div>
                      <div className="font-mono text-[10px] text-on-surface-variant">{e.userId}</div>
                    </td>
                    <td className="max-w-[220px] px-3 py-2.5 text-on-surface-variant" title={e.reason || ""}>
                      {e.reason ? (e.reason.length > 60 ? `${e.reason.slice(0, 57)}…` : e.reason) : "—"}
                    </td>
                  </tr>
                ))}
                {!loading && rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-on-surface-variant">
                      No record changes match the selected filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-outline-variant/30 px-4 py-2.5 text-xs text-on-surface-variant">
              <span>Page {page} of {totalPages}</span>
              <div className="flex gap-2">
                <button type="button" disabled={page <= 1} onClick={() => setCurrentPage(page - 1)} className="rounded border border-outline-variant px-3 py-1 disabled:opacity-40">Prev</button>
                <button type="button" disabled={page >= totalPages} onClick={() => setCurrentPage(page + 1)} className="rounded border border-outline-variant px-3 py-1 disabled:opacity-40">Next</button>
              </div>
            </div>
          )}
        </section>
      </div>
    </AppLayout>
  );
}
