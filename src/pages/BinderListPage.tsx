"use client";

import React, { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import AppLayout from "@/components/layout/AppLayout";
import { bindersClient } from "@/services/binders-client";
import { mastersClient } from "@/services/masters-client";
import { Binder } from "@/domain/types";

interface LookupResult {
  entityType: string;
  details: string;
  targetHref: string;
  targetLabel: string;
}

const fieldClass = "min-h-11 w-full rounded-lg border border-outline-variant bg-surface-container-low px-3 text-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none";

export default function BinderListPage() {
  const [binders, setBinders] = useState<Binder[]>([]);
  const [listSearch, setListSearch] = useState("");
  const [barcode, setBarcode] = useState("");
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [lookingUp, setLookingUp] = useState(false);

  useEffect(() => {
    let active = true;
    bindersClient.getBinders()
      .then((response) => {
        if (!active) return;
        if (!response.ok || !response.data) {
          setError(response.error?.message || "Could not load batch records.");
          return;
        }
        setBinders(response.data);
      })
      .catch((loadError: unknown) => {
        console.error("Could not load batch records:", loadError);
        if (active) setError("Could not load batch records. Please reload and try again.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const filteredBinders = useMemo(() => {
    const query = listSearch.trim().toLowerCase();
    if (!query) return binders;
    return binders.filter((binder) =>
      [binder.productName, binder.strength, binder.productCode, binder.lotNo, binder.batchNo, binder.barcode]
        .some((value) => value?.toLowerCase().includes(query))
    );
  }, [binders, listSearch]);

  const findBarcode = async (event: FormEvent) => {
    event.preventDefault();
    const code = barcode.trim();
    setLookup(null);
    setError("");
    if (!code) {
      setError("Scan or enter a tray, crate, rack, row, cold-room, or batch code.");
      return;
    }

    setLookingUp(true);
    try {
      const response = await mastersClient.resolveBarcode(code);
      if (!response.ok) {
        setError(response.error?.message || "Barcode lookup failed.");
        return;
      }
      if (!response.data?.found || !response.data.entity || !response.data.entityType) {
        setError(`No tray, batch, or storage record matches "${code}".`);
        return;
      }

      const { entity, entityType, details } = response.data;
      if (entityType === "TRAY") {
        if (!entity.binderId || !entity.id) {
          setError("This tray barcode is not linked to a batch record.");
          return;
        }
        setLookup({
          entityType,
          details: details || `Tray ${entity.trayNumber} · ${entity.barcode}`,
          targetHref: `/binders/${encodeURIComponent(entity.binderId)}?tray=${encodeURIComponent(entity.id)}`,
          targetLabel: "Open this tray label",
        });
        return;
      }
      if (entityType === "BINDER") {
        setLookup({
          entityType,
          details: details || `${entity.productName} · ${entity.batchNo}`,
          targetHref: `/binders/${encodeURIComponent(entity.id)}`,
          targetLabel: "Open batch and tray labels",
        });
        return;
      }

      const storageCode = entity.barcode || entity.code || code;
      setLookup({
        entityType,
        details: details || `${entity.name || entity.code || storageCode}`,
        targetHref: `/cold-room-map?search=${encodeURIComponent(storageCode)}`,
        targetLabel: "View storage contents",
      });
    } catch (lookupError) {
      console.error("Barcode lookup failed:", lookupError);
      setError("Barcode lookup failed. Please try again.");
    } finally {
      setLookingUp(false);
    }
  };

  return (
    <AppLayout screenCode="S06">
      <main className="mx-auto flex w-full max-w-7xl flex-col gap-6 pb-12">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-mono text-xs font-semibold text-primary">S06 · BATCH REGISTER</p>
            <h1 className="mt-1 text-2xl font-bold text-on-surface">Binder list &amp; barcode lookup</h1>
            <p className="mt-2 text-sm text-on-surface-variant">
              Scan or enter a tray or storage code to open its label or see the matching location contents.
            </p>
          </div>
          <Link href="/binders/new" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary">
            + Create batch
          </Link>
        </header>

        <section className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4 shadow-sm">
          <div className="mb-3">
            <h2 className="font-semibold text-on-surface">Universal tray &amp; storage lookup</h2>
            <p className="mt-1 text-xs text-on-surface-variant">
              Use a keyboard-wedge scanner and press Enter, or type a code such as a BND tray label, CRATE, RACK, ROW, or cold-room code.
            </p>
          </div>
          <form onSubmit={findBarcode} className="flex flex-col gap-3 sm:flex-row">
            <label htmlFor="binder-barcode-lookup" className="sr-only">Scan or enter a barcode or room code</label>
            <input
              id="binder-barcode-lookup"
              autoComplete="off"
              autoFocus
              value={barcode}
              onChange={(event) => { setBarcode(event.target.value); setLookup(null); }}
              className={`${fieldClass} flex-1 font-mono`}
              placeholder="Scan tray barcode or enter tray / crate / rack / row / room code"
            />
            <button type="submit" disabled={lookingUp} className="min-h-11 rounded-lg bg-primary px-5 text-sm font-semibold text-on-primary disabled:opacity-50">
              {lookingUp ? "Looking up…" : "Scan / look up"}
            </button>
          </form>
          {error && <p role="alert" className="mt-3 rounded-lg bg-error-container/50 p-3 text-sm text-on-error-container">{error}</p>}
          {lookup && (
            <div role="status" className="mt-3 flex flex-col gap-3 rounded-lg border border-primary/20 bg-primary-container/20 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-semibold text-on-surface">{lookup.entityType} matched</p>
                <p className="mt-1 text-sm text-on-surface-variant">{lookup.details}</p>
                {lookup.entityType === "TRAY" && (
                  <p className="mt-1 text-xs text-on-surface-variant">Issued barcode values are fixed; authorized users can edit the tray details.</p>
                )}
              </div>
              <Link href={lookup.targetHref} className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary">
                {lookup.targetLabel}
              </Link>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4 shadow-sm">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-semibold text-on-surface">Batch records</h2>
              <p className="mt-1 text-xs text-on-surface-variant">{binders.length} registered batches · tray labels may be issued in increments up to each batch capacity.</p>
            </div>
            <label className="w-full sm:max-w-sm">
              <span className="sr-only">Filter batch records</span>
              <input value={listSearch} onChange={(event) => setListSearch(event.target.value)} className={fieldClass} placeholder="Filter product, lot, batch, or barcode" />
            </label>
          </div>
          {loading ? (
            <p className="py-8 text-center text-sm text-on-surface-variant">Loading batch records…</p>
          ) : filteredBinders.length ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-surface-container-low text-xs uppercase tracking-wide text-on-surface-variant">
                  <tr>
                    <th className="px-3 py-3">Product</th>
                    <th className="px-3 py-3">Lot / Batch</th>
                    <th className="px-3 py-3">Batch barcode</th>
                    <th className="px-3 py-3">Tray labels</th>
                    <th className="px-3 py-3">Phase</th>
                    <th className="px-3 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/40">
                  {filteredBinders.map((binder) => {
                    return (
                      <tr key={binder.id} className="hover:bg-surface-container-low/50">
                        <td className="px-3 py-3">
                          <p className="font-semibold text-on-surface">{binder.productName}</p>
                          <p className="text-xs text-on-surface-variant">{binder.strength}</p>
                        </td>
                        <td className="px-3 py-3">
                          <p className="font-mono text-xs text-on-surface">{binder.lotNo}</p>
                          <p className="font-mono text-xs text-on-surface-variant">{binder.batchNo}</p>
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-on-surface">{binder.barcode || "—"}</td>
                        <td className="px-3 py-3 text-on-surface">{binder.issuedTrayCount ?? 0} / {binder.trayCount ?? "—"}</td>
                        <td className="px-3 py-3 text-on-surface-variant">{binder.stageSummary || binder.stageId}</td>
                        <td className="px-3 py-3 text-right">
                          <Link href={`/binders/${encodeURIComponent(binder.id)}`} className="font-semibold text-primary hover:underline">Open labels</Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-on-surface-variant">{listSearch ? "No batch records match this filter." : "No batches have been created yet."}</p>
          )}
        </section>
      </main>
    </AppLayout>
  );
}
