"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { bindersClient } from "@/services/binders-client";
import { summarizeColdRoomExcursions } from "@/domain/batch-report";
import { fmtDateTime } from "@/services/format";
import type { Binder, BinderTraceData } from "@/domain/types";

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Hours:Minutes:Seconds — hours may exceed 24 for long cumulative excursions. */
function formatHms(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}

function formatDatePart(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, { day: "2-digit", month: "2-digit", year: "numeric" });
}

function formatTimePart(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

export default function InspectionRecordPrintPage() {
  const [binders, setBinders] = useState<Binder[]>([]);
  const [selectedBinderId, setSelectedBinderId] = useState("");
  const [trace, setTrace] = useState<BinderTraceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [clock, setClock] = useState(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    bindersClient.getBinders()
      .then((response) => {
        if (!active) return;
        if (!response.ok || !response.data) {
          setError(response.error?.message || "Could not load product batches.");
          return;
        }
        setBinders(response.data);
        const requestedBinderId = new URLSearchParams(window.location.search).get("binder");
        setSelectedBinderId(
          response.data.some((binder) => binder.id === requestedBinderId)
            ? requestedBinderId || ""
            : response.data[0]?.id || ""
        );
      })
      .catch((loadError: unknown) => {
        console.error("Could not load inspection record batches:", loadError);
        if (active) setError("Could not load product batches. Please reload and try again.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedBinderId) {
      setTrace(null);
      return;
    }
    let active = true;
    setTrace(null);
    bindersClient.getBinderTrace(selectedBinderId)
      .then((response) => {
        if (!active) return;
        if (!response.ok || !response.data) {
          setError(response.error?.message || "Could not load the selected batch history.");
          return;
        }
        setError("");
        setTrace(response.data);
      })
      .catch((traceError: unknown) => {
        console.error("Could not load batch trace:", traceError);
        if (active) setError("Could not load the selected batch history.");
      });
    return () => {
      active = false;
    };
  }, [selectedBinderId]);

  const actorMap = useMemo(
    () => new Map(trace?.actors.map((actor) => [actor.userId, actor.fullName]) || []),
    [trace?.actors]
  );
  const excursion = useMemo(
    () => (trace ? summarizeColdRoomExcursions(trace.events, trace.trays, clock) : null),
    [trace, clock]
  );

  const binder = trace?.binder;

  return (
    <div className="min-h-screen bg-surface-container-high text-on-surface">
      <style jsx global>{`
        @media print {
          @page { size: A4 landscape; margin: 10mm; }
          html, body { width: 100% !important; min-width: 0 !important; overflow: visible !important; }
          body { background: white !important; }
          .no-print { display: none !important; }
          .print-sheet { width: 100% !important; max-width: none !important; margin: 0 !important; border: 0 !important; box-shadow: none !important; padding: 0 !important; }
          .print-sheet .overflow-x-auto { overflow: visible !important; }
          .print-sheet table { width: 100% !important; min-width: 0 !important; table-layout: fixed; }
          .print-sheet th, .print-sheet td { padding: 3pt !important; white-space: normal !important; overflow-wrap: anywhere; }
          .print-sheet thead { display: table-header-group; }
          .print-sheet tr { break-inside: avoid; page-break-inside: avoid; }
          .print-break { break-inside: avoid; page-break-inside: avoid; }
        }
      `}</style>

      <header className="no-print sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-outline-variant bg-surface-container-lowest px-4 py-3 shadow-sm">
        <div>
          <h1 className="text-lg font-bold">Cold-room inspection record</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/reports" className="inline-flex min-h-10 items-center rounded-lg border border-outline-variant px-3 text-sm font-semibold">Reports</Link>
          <Link href="/reports/batch-print" className="inline-flex min-h-10 items-center rounded-lg border border-outline-variant px-3 text-sm font-semibold">Batch print</Link>
          <button type="button" onClick={() => window.print()} disabled={!trace} className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary disabled:opacity-50">
            Print / Save as PDF
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
        <div className="no-print rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4">
          <label className="block text-xs font-semibold uppercase tracking-wide text-on-surface-variant" htmlFor="batch-select">
            Select product / batch
          </label>
          <select
            id="batch-select"
            className="mt-2 min-h-11 w-full rounded-lg border border-outline-variant bg-surface-container-lowest px-3 text-sm text-on-surface sm:max-w-2xl"
            value={selectedBinderId}
            onChange={(event) => setSelectedBinderId(event.target.value)}
            disabled={loading || binders.length === 0}
          >
            <option value="">{loading ? "Loading batches..." : binders.length ? "Select a batch" : "No batches available"}</option>
            {binders.map((item) => (
              <option key={item.id} value={item.id}>
                {item.productName} · Lot {item.lotNo} · Batch {item.batchNo}
              </option>
            ))}
          </select>
        </div>

        {error && <div role="alert" className="rounded-lg bg-error-container/50 p-4 text-sm text-on-error-container">{error}</div>}
        {loading && <p className="text-sm text-on-surface-variant">Loading batch records…</p>}
        {!loading && binders.length === 0 && !error && (
          <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-6 text-sm text-on-surface-variant">
            No product batches exist yet. Create a batch to start its cold-room excursion record.
          </div>
        )}
        {selectedBinderId && !trace && !error && !loading && (
          <p className="text-sm text-on-surface-variant">Loading selected batch trace…</p>
        )}

        {trace && binder && excursion && (
          <article className="print-sheet mx-auto max-w-6xl rounded-xl border border-outline-variant bg-white p-5 shadow-sm sm:p-8">
            <div className="border-b-2 border-on-surface pb-3 text-center">
              <h2 className="text-lg font-bold uppercase tracking-wide">Inspection Record for Lyophilized Vial</h2>
              <p className="mt-1 text-xs text-on-surface-variant">
                Cold-room excursion log — generated {fmtDateTime(clock)}
              </p>
            </div>

            <section className="print-break mt-4">
              <dl className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  ["Product", binder.productName],
                  ["Strength", binder.strength || "—"],
                  ["Batch code", binder.batchNo],
                  ["Inspection lot no.", binder.lotNo],
                  ["Batch size", binder.batchSize || "—"],
                  ["Trays", String(trace.trays.length)],
                ].map(([label, value]) => (
                  <div key={label} className="rounded border border-outline-variant px-2 py-1.5">
                    <dt className="text-[10px] font-semibold uppercase text-on-surface-variant">{label}</dt>
                    <dd className="mt-0.5 break-words text-xs font-semibold">{value}</dd>
                  </div>
                ))}
              </dl>
            </section>

            <section className="mt-4">
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wide">Product movement — removed from / returned to cold room</h3>
              {excursion.rows.length === 0 ? (
                <p className="rounded-lg bg-surface-container-low p-4 text-sm text-on-surface-variant">
                  {excursion.hasRecords
                    ? "Excursion events exist but could not be paired into complete rows."
                    : "No cold-room excursions recorded for this batch yet."}
                </p>
              ) : (
                <div className="overflow-x-auto rounded border border-outline-variant">
                  <table className="w-full border-collapse text-left text-[11px]">
                    <thead className="bg-surface-container-low">
                      <tr>
                        <th className="p-1.5" rowSpan={1}>Sl</th>
                        <th className="p-1.5">Tray</th>
                        <th className="p-1.5" colSpan={3}>Removed from cold room</th>
                        <th className="p-1.5">Vials out</th>
                        <th className="p-1.5" colSpan={3}>Returned to cold room</th>
                        <th className="p-1.5">Dilution vials</th>
                        <th className="p-1.5">Inspected ret.</th>
                        <th className="p-1.5">Uninsp. ret.</th>
                        <th className="p-1.5">Time outside</th>
                        <th className="p-1.5">Remarks</th>
                      </tr>
                      <tr className="border-t border-outline-variant">
                        <th className="p-1.5" />
                        <th className="p-1.5" />
                        <th className="p-1.5">Date</th>
                        <th className="p-1.5">Time</th>
                        <th className="p-1.5">Done by</th>
                        <th className="p-1.5" />
                        <th className="p-1.5">Date</th>
                        <th className="p-1.5">Time</th>
                        <th className="p-1.5">Done by</th>
                        <th className="p-1.5" />
                        <th className="p-1.5" />
                        <th className="p-1.5" />
                        <th className="p-1.5">(HH:MM:SS)</th>
                        <th className="p-1.5" />
                      </tr>
                    </thead>
                    <tbody>
                      {excursion.rows.map((row, index) => (
                        <tr key={`${row.trayId}-${row.unloadedAt}`} className="border-t border-outline-variant align-top">
                          <td className="p-1.5 text-center">{index + 1}</td>
                          <td className="p-1.5 font-semibold">{row.trayNumber ?? row.trayId}</td>
                          <td className="p-1.5">{formatDatePart(row.unloadedAt)}</td>
                          <td className="p-1.5">{formatTimePart(row.unloadedAt)}</td>
                          <td className="p-1.5">{actorMap.get(row.unloadedBy) || row.unloadedBy}</td>
                          <td className="p-1.5 text-center">{row.vialsOutside ?? "—"}</td>
                          <td className="p-1.5">{row.returnedAt ? formatDatePart(row.returnedAt) : "—"}</td>
                          <td className="p-1.5">{row.returnedAt ? formatTimePart(row.returnedAt) : "—"}</td>
                          <td className="p-1.5">{row.returnedBy ? (actorMap.get(row.returnedBy) || row.returnedBy) : "—"}</td>
                          <td className="p-1.5 text-center">{row.dilutionVialCount ?? "—"}</td>
                          <td className="p-1.5 text-center">{row.inspectedVialsReturned ?? "—"}</td>
                          <td className="p-1.5 text-center">{row.uninspectedVialsReturned ?? "—"}</td>
                          <td className="p-1.5 font-mono font-semibold">
                            {formatHms(row.durationMs)}{row.open ? " *" : ""}
                          </td>
                          <td className="p-1.5">{row.remarks}</td>
                        </tr>
                      ))}
                      <tr className="border-t-2 border-on-surface font-bold">
                        <td className="p-1.5" colSpan={12}>Cumulative time outside cold room</td>
                        <td className="p-1.5 font-mono">{excursion.totalDurationMs === null ? "—" : formatHms(excursion.totalDurationMs)}</td>
                        <td className="p-1.5" />
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
              {(excursion.rows.some((row) => row.open) || excursion.historyIncomplete) && (
                <p className="mt-2 text-[11px] text-on-surface-variant">
                  {excursion.rows.some((row) => row.open) &&
                    `* Tray is currently outside the cold room — duration is live as of ${fmtDateTime(clock)}.`}
                  {excursion.historyIncomplete && " Movement history is incomplete; unmatched events are flagged rather than counted as zero."}
                </p>
              )}
            </section>

            <section className="print-break mt-8 grid grid-cols-3 gap-6">
              {[
                ["Prepared by", ""],
                ["Checked by", ""],
                ["Approved by", ""],
              ].map(([role]) => (
                <div key={role} className="border-t border-on-surface pt-1.5 text-center">
                  <p className="text-[10px] font-semibold uppercase tracking-wide">{role}</p>
                  <p className="mt-4 text-[10px] text-on-surface-variant">Name / Sign / Date</p>
                </div>
              ))}
            </section>
          </article>
        )}
      </main>
    </div>
  );
}
