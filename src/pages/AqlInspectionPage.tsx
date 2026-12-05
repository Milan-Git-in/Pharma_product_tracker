"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import AppLayout from "@/components/layout/AppLayout";
import Modal from "@/components/ui/Modal";
import { useSession } from "@/services/session";
import {
  aqlClient,
  type AqlCheck,
  type AqlPendingBatch,
  type AqlStatus,
} from "@/services/aql-client";
import { fmtDateTime } from "@/services/format";

export default function AqlInspectionPage() {
  const { currentUser } = useSession();
  const isQa = Boolean(currentUser?.roles?.includes("QA"));

  const [pending, setPending] = useState<AqlPendingBatch[]>([]);
  const [pendingLoading, setPendingLoading] = useState(true);
  const [lookupId, setLookupId] = useState("");
  const [status, setStatus] = useState<AqlStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Sign dialog state
  const [signOpen, setSignOpen] = useState(false);
  const [outcome, setOutcome] = useState<"PASS" | "FAIL">("PASS");
  const [samples, setSamples] = useState<Set<string>>(new Set());
  const [vials, setVials] = useState<Record<string, number>>({});
  const [remarks, setRemarks] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [lastCheck, setLastCheck] = useState<AqlCheck | null>(null);

  const refreshPending = useCallback(async () => {
    setPendingLoading(true);
    const res = await aqlClient.listPending();
    setPendingLoading(false);
    if (res.ok && res.data) {
      setPending(res.data);
    } else {
      setNotice({ type: "err", text: res.error?.message || "Could not load pending AQL batches." });
    }
  }, []);

  useEffect(() => {
    void refreshPending();
  }, [refreshPending]);

  const loadStatus = useCallback(async (binderId: string) => {
    const id = binderId.trim();
    if (!id) return;
    setStatusLoading(true);
    setNotice(null);
    const res = await aqlClient.getStatus(id);
    setStatusLoading(false);
    if (res.ok && res.data) {
      setStatus(res.data);
      setLookupId(id);
    } else {
      setStatus(null);
      setNotice({ type: "err", text: res.error?.message || "Could not load AQL status for that batch." });
    }
  }, []);

  const openSignDialog = () => {
    const suggested = status?.eligibility.suggestedSampleTrayIds ?? [];
    setOutcome("PASS");
    setSamples(new Set(suggested));
    setVials(Object.fromEntries(suggested.map((trayId) => [trayId, 0])));
    setRemarks("");
    setPassword("");
    setSignOpen(true);
  };

  const toggleSample = (trayId: string) => {
    setSamples((current) => {
      const next = new Set(current);
      if (next.has(trayId)) {
        next.delete(trayId);
        setVials((map) => {
          const copy = { ...map };
          delete copy[trayId];
          return copy;
        });
      } else {
        next.add(trayId);
        setVials((map) => ({ ...map, [trayId]: map[trayId] ?? 0 }));
      }
      return next;
    });
  };

  const submitCheck = async () => {
    if (!status) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const res = await aqlClient.createCheck({
        binderId: status.binder.id,
        outcome,
        samples: Array.from(samples).map((trayId) => ({
          trayId,
          vialsTaken: Number.isSafeInteger(vials[trayId]) ? vials[trayId] : 0,
        })),
        remarks: remarks.trim() || undefined,
        password,
      });
      if (!res.ok || !res.data) {
        setNotice({ type: "err", text: res.error?.message || "Could not record the AQL check." });
        return;
      }
      setSignOpen(false);
      setPassword("");
      setLastCheck(res.data.check);
      setNotice({
        type: "ok",
        text:
          res.data.check.outcome === "FAIL"
            ? `AQL FAIL signed — ${res.data.check.traysAffected} tray(s) marked uninspected.`
            : "AQL PASS signed.",
      });
      await Promise.all([refreshPending(), loadStatus(status.binder.id)]);
    } catch (error) {
      setNotice({ type: "err", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setSubmitting(false);
    }
  };

  const vialsTotal = Array.from(samples).reduce((sum, trayId) => sum + (vials[trayId] ?? 0), 0);

  return (
    <AppLayout>
      <main className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6">
        <header className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold text-on-surface">AQL Inspection</h1>
          <p className="max-w-3xl text-sm text-on-surface-variant">
            Acceptance quality check for fully inspected batches. QA draws samples (suggested: top 2,
            middle 2, bottom 2 trays), records diluted vials taken, and signs PASS or FAIL with password
            re-entry. A FAIL marks every tray of the batch uninspected and can only be undone by an Admin
            from the batch detail page.
          </p>
        </header>

        {notice && (
          <div
            className={`rounded-lg border p-3 text-sm ${
              notice.type === "ok"
                ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                : "border-error/40 bg-error-container/30 text-on-error-container"
            }`}
          >
            {notice.text}
          </div>
        )}

        <section className="rounded-xl bg-surface-container-lowest p-6 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-on-surface">Batches awaiting AQL</h2>
            <button
              type="button"
              onClick={() => void refreshPending()}
              className="min-h-9 rounded-lg border border-outline-variant px-3 text-sm font-semibold text-on-surface"
            >
              Refresh
            </button>
          </div>
          <p className="mt-1 text-xs text-on-surface-variant">
            Every tray fully inspected, none at a final stage, and no active PASS check yet.
          </p>
          {pendingLoading ? (
            <p className="mt-4 text-sm text-on-surface-variant">Loading…</p>
          ) : pending.length === 0 ? (
            <p className="mt-4 text-sm text-on-surface-variant">No batches are waiting for AQL right now.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-outline-variant text-xs uppercase tracking-wide text-on-surface-variant">
                    <th className="py-2 pr-4 font-medium">Product</th>
                    <th className="py-2 pr-4 font-medium">Strength</th>
                    <th className="py-2 pr-4 font-medium">Lot / Batch</th>
                    <th className="py-2 pr-4 font-medium">Trays</th>
                    <th className="py-2 font-medium" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant">
                  {pending.map((batch) => (
                    <tr key={batch.binderId}>
                      <td className="py-2 pr-4 font-medium text-on-surface">{batch.productName}</td>
                      <td className="py-2 pr-4 text-on-surface-variant">{batch.strength}</td>
                      <td className="py-2 pr-4 font-mono text-xs text-on-surface-variant">
                        {batch.lotNo} / {batch.batchNo}
                      </td>
                      <td className="py-2 pr-4 text-on-surface-variant">{batch.trayCount}</td>
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          onClick={() => void loadStatus(batch.binderId)}
                          className="min-h-9 rounded-lg bg-primary px-3 text-sm font-semibold text-on-primary"
                        >
                          Start AQL
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="rounded-xl bg-surface-container-lowest p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-on-surface">Batch lookup</h2>
          <p className="mt-1 text-xs text-on-surface-variant">
            Paste a batch id to view its AQL status and history.
          </p>
          <form
            className="mt-3 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void loadStatus(lookupId);
            }}
          >
            <input
              value={lookupId}
              onChange={(event) => setLookupId(event.target.value)}
              placeholder="Batch id"
              className="min-h-10 flex-1 rounded-lg border border-outline-variant bg-surface px-3 font-mono text-sm"
            />
            <button
              type="submit"
              disabled={statusLoading || !lookupId.trim()}
              className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary disabled:opacity-50"
            >
              {statusLoading ? "Loading…" : "Load"}
            </button>
          </form>
        </section>

        {status && (
          <section className="rounded-xl bg-surface-container-lowest p-6 shadow-sm">
            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <div>
                <h2 className="text-lg font-semibold text-on-surface">
                  {status.binder.productName} — {status.binder.strength}
                </h2>
                <p className="mt-1 font-mono text-xs text-on-surface-variant">
                  {status.binder.id} · Lot {status.binder.lotNo} · Batch {status.binder.batchNo}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Link
                  href={`/binders/${encodeURIComponent(status.binder.id)}`}
                  className="min-h-9 rounded-lg border border-outline-variant px-3 py-2 text-sm font-semibold text-on-surface"
                >
                  Batch detail
                </Link>
                {isQa && status.eligibility.eligible && (
                  <button
                    type="button"
                    onClick={openSignDialog}
                    className="min-h-9 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary"
                  >
                    New AQL check
                  </button>
                )}
              </div>
            </div>

            {!status.eligibility.eligible && (
              <p className="mt-4 rounded-lg bg-surface-container-low p-3 text-sm text-on-surface-variant">
                {status.eligibility.reason}
              </p>
            )}

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-outline-variant text-xs uppercase tracking-wide text-on-surface-variant">
                    <th className="py-2 pr-4 font-medium">Tray</th>
                    <th className="py-2 pr-4 font-medium">Stage</th>
                    <th className="py-2 pr-4 font-medium">Inspection</th>
                    <th className="py-2 pr-4 font-medium">Inspected vials</th>
                    <th className="py-2 font-medium">Quantity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant">
                  {status.eligibility.trays.map((tray) => (
                    <tr key={tray.trayId}>
                      <td className="py-2 pr-4 font-medium text-on-surface">{tray.trayNumber}</td>
                      <td className="py-2 pr-4 text-on-surface-variant">{tray.stageName}</td>
                      <td className="py-2 pr-4">
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                            tray.inspectionStatus === "INSPECTED"
                              ? "bg-emerald-100 text-emerald-900"
                              : tray.inspectionStatus === "PARTIALLY_INSPECTED"
                                ? "bg-amber-100 text-amber-900"
                                : "bg-surface-container-high text-on-surface-variant"
                          }`}
                        >
                          {tray.inspectionStatus ?? "NOT INSPECTED"}
                        </span>
                      </td>
                      <td className="py-2 pr-4 text-on-surface-variant">{tray.inspectedVialCount ?? "—"}</td>
                      <td className="py-2 text-on-surface-variant">{tray.quantity ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {status.checks.length > 0 && (
              <div className="mt-6">
                <h3 className="text-sm font-semibold text-on-surface">AQL history</h3>
                <ul className="mt-2 divide-y divide-outline-variant">
                  {status.checks.map((check) => (
                    <li key={check.id} className="flex flex-col gap-1 py-2 text-sm sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                            check.outcome === "FAIL"
                              ? "bg-error-container text-on-error-container"
                              : "bg-emerald-100 text-emerald-900"
                          }`}
                        >
                          {check.outcome}
                        </span>
                        {check.undoneAt && (
                          <span className="rounded-full bg-surface-container-high px-2 py-0.5 text-xs font-medium text-on-surface-variant">
                            Undone
                          </span>
                        )}
                        <span className="text-on-surface-variant">
                          {fmtDateTime(check.signedAt)} · {check.signedByName}
                        </span>
                      </div>
                      <span className="text-xs text-on-surface-variant">
                        Trays {check.sampledTrays.map((tray) => `${tray.trayNumber}${tray.vialsTaken > 0 ? ` (${tray.vialsTaken}v)` : ""}`).join(", ")}
                        {check.outcome === "FAIL" ? ` · ${check.traysAffected} tray(s) uninspected` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {lastCheck && (
          <section className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900">
            <p className="font-semibold">Last signed check: {lastCheck.outcome}</p>
            <p className="mt-1 text-xs">
              {lastCheck.sampledTrays.map((tray) => `Tray ${tray.trayNumber}: ${tray.vialsTaken} vial(s)`).join(" · ") || "No vials recorded"}
              {lastCheck.remarks ? ` — ${lastCheck.remarks}` : ""}
            </p>
          </section>
        )}
      </main>

      <Modal
        isOpen={signOpen}
        onClose={() => {
          if (!submitting) setSignOpen(false);
        }}
        title="Record AQL inspection"
        subtitle="Sign the result with your password. Sampled vials are recorded as diluted; a failure marks every tray of this batch uninspected."
        maxWidth="lg"
      >
        <div className="space-y-4">
          {outcome === "FAIL" && (
            <div className="rounded-lg border border-error/40 bg-error-container/30 p-4 text-sm text-on-error-container">
              <p className="font-semibold">A failed AQL check marks ALL trays of this batch uninspected.</p>
              <p className="mt-1">This cannot be reversed by QA — only an Admin can undo it.</p>
            </div>
          )}
          <div className="flex gap-2">
            {(["PASS", "FAIL"] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setOutcome(option)}
                className={`min-h-10 flex-1 rounded-lg border px-4 text-sm font-semibold ${
                  outcome === option
                    ? option === "FAIL"
                      ? "border-error bg-error text-on-error"
                      : "border-primary bg-primary text-on-primary"
                    : "border-outline-variant text-on-surface"
                }`}
              >
                {option === "FAIL" ? "Fail" : "Pass"}
              </button>
            ))}
          </div>
          <fieldset>
            <legend className="text-sm font-medium text-on-surface">Sampled trays</legend>
            <p className="mt-1 text-xs text-on-surface-variant">
              Suggested draw: top 2, middle 2, bottom 2 trays. Enter how many vials were taken from each
              sampled tray — taken vials are recorded as diluted and reduce the tray quantity.
            </p>
            <div className="mt-2 grid max-h-64 gap-1 overflow-y-auto rounded-lg border border-outline-variant p-2 sm:grid-cols-2">
              {(status?.eligibility.trays ?? []).map((tray) => (
                <div key={tray.trayId} className="flex items-center gap-2 rounded px-2 py-1 text-sm text-on-surface hover:bg-surface-container-low">
                  <input
                    type="checkbox"
                    checked={samples.has(tray.trayId)}
                    onChange={() => toggleSample(tray.trayId)}
                  />
                  <span className="flex-1">
                    Tray {tray.trayNumber} · {tray.stageName}
                    <span className="block text-[11px] text-on-surface-variant">
                      {tray.inspectedVialCount ?? "—"} inspected{tray.quantity !== null ? ` / ${tray.quantity} total` : ""}
                    </span>
                  </span>
                  {samples.has(tray.trayId) && (
                    <label className="flex items-center gap-1 text-xs text-on-surface-variant">
                      Vials
                      <input
                        type="number"
                        min={0}
                        max={tray.inspectedVialCount ?? tray.quantity ?? 10000}
                        step={1}
                        value={vials[tray.trayId] ?? 0}
                        onChange={(event) => {
                          const parsed = Number.parseInt(event.target.value, 10);
                          setVials((map) => ({
                            ...map,
                            [tray.trayId]: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
                          }));
                        }}
                        className="w-16 rounded border border-outline-variant bg-surface px-2 py-1 text-right"
                      />
                    </label>
                  )}
                </div>
              ))}
            </div>
          </fieldset>
          <label className="flex flex-col gap-1 text-sm font-medium text-on-surface">
            Remarks{outcome === "FAIL" ? " (required)" : " (optional)"}
            <textarea
              value={remarks}
              onChange={(event) => setRemarks(event.target.value)}
              minLength={outcome === "FAIL" ? 5 : undefined}
              maxLength={2_000}
              rows={3}
              className="rounded-lg border border-outline-variant bg-surface px-3 py-2"
              placeholder={outcome === "FAIL" ? "Describe the AQL failure" : "Optional notes"}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-on-surface">
            Confirm with your password
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              className="min-h-10 rounded-lg border border-outline-variant bg-surface px-3"
            />
          </label>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-on-surface-variant">
              {samples.size} tray(s) sampled · {vialsTotal} vial(s) diluted
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setSignOpen(false)}
                className="min-h-10 rounded-lg border border-outline-variant px-4 text-sm font-semibold text-on-surface disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  submitting ||
                  samples.size === 0 ||
                  password.length === 0 ||
                  (outcome === "FAIL" && remarks.trim().length < 5)
                }
                onClick={() => void submitCheck()}
                className={`min-h-10 rounded-lg px-4 text-sm font-semibold text-on-primary disabled:opacity-50 ${
                  outcome === "FAIL" ? "bg-error" : "bg-primary"
                }`}
              >
                {submitting ? "Signing…" : `Sign ${outcome === "FAIL" ? "failure" : "pass"}`}
              </button>
            </div>
          </div>
        </div>
      </Modal>
    </AppLayout>
  );
}
