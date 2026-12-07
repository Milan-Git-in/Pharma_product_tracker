"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import JsBarcode from "jsbarcode";
import QRCode from "qrcode";
import AppLayout from "@/components/layout/AppLayout";
import { bindersClient } from "@/services/binders-client";
import { mastersClient } from "@/services/masters-client";
import { Binder, BarcodeFormat, MovementEvent, ProductTray, StorageCrate, WorkflowStage } from "@/domain/types";
import { MAX_TRAYS_PER_BATCH } from "@/domain/barcode";
import { downloadTrayLabelsA4Pdf } from "@/services/labelPrint";
import { createIdempotencyKey } from "@/services/auth-client";
import { useSession } from "@/services/session";
import RecordAuditDrawer from "@/components/audit/RecordAuditDrawer";
import { can } from "@/services/permission";
import { aqlClient, type AqlCheck, type AqlStatus } from "@/services/aql-client";
import { getProductIdentityKey } from "@/domain/storage";
import Modal from "@/components/ui/Modal";
import { fmtDateTime } from "@/services/format";

interface BinderTrace {
  binder: Binder;
  trays: ProductTray[];
  events: MovementEvent[];
  stages: WorkflowStage[];
  actors: Array<{ userId: string; fullName: string }>;
}

interface CrateProductSummary {
  trayCount: number;
  productKey?: string;
  productNames: Set<string>;
  hasMixedProducts: boolean;
  hasUnverifiedProduct: boolean;
}

function getRouteBinderId(): string | null {
  if (typeof window === "undefined") return null;
  const hashPath = window.location.hash.replace(/^#/, "").split("?")[0];
  const match =
    window.location.pathname.match(/^\/binders\/([^/]+)\/?$/) ||
    hashPath.match(/^\/binders\/([^/]+)\/?$/);
  const id = match?.[1];
  if (id && id !== "detail" && id !== "new") return id;
  return new URLSearchParams(window.location.search).get("binder");
}

function getRouteTrayId(): string | null {
  if (typeof window === "undefined") return null;
  const hashQuery = window.location.hash.split("?")[1] || "";
  return new URLSearchParams(window.location.search).get("tray") ||
    new URLSearchParams(hashQuery).get("tray");
}

const BarcodePreview: React.FC<{ value: string; symbology: BarcodeFormat["symbology"] }> = ({
  value,
  symbology,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [qrDataUrl, setQrDataUrl] = useState("");

  useEffect(() => {
    if (symbology === "QR") {
      QRCode.toDataURL(value, { width: 144, margin: 1 }).then(setQrDataUrl).catch((error: unknown) => {
        console.error("Could not render tray QR preview:", error);
      });
    } else if (svgRef.current) {
      try {
        JsBarcode(svgRef.current, value, {
          format: "CODE128",
          displayValue: true,
          fontSize: 11,
          height: 44,
          margin: 4,
        });
      } catch (error) {
        console.error("Could not render tray barcode preview:", error);
      }
    }
  }, [symbology, value]);

  return symbology === "QR" ? (
    qrDataUrl ? <img src={qrDataUrl} alt={`QR code ${value}`} className="h-28 w-28" /> : <span>Preparing QR…</span>
  ) : (
    <svg ref={svgRef} role="img" aria-label={`Barcode ${value}`} className="max-w-full" />
  );
};

export default function BinderDetailPage() {
  const { currentUser } = useSession();
  const bootstrappedTraceId = useRef<string | null>(null);
  const [binders, setBinders] = useState<Binder[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [trace, setTrace] = useState<BinderTrace | null>(null);
  const [symbology, setSymbology] = useState<BarcodeFormat["symbology"]>("CODE128");
  const [trayCountInput, setTrayCountInput] = useState("");
  const [capacityInput, setCapacityInput] = useState("");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [issuing, setIssuing] = useState(false);
  const [reissueOpen, setReissueOpen] = useState(false);
  const [reissueReason, setReissueReason] = useState("");
  const [reissuing, setReissuing] = useState(false);
  const reissueIdempotencyKey = useRef<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [feedback, setFeedback] = useState<{ type: "error" | "success"; message: string } | null>(null);
  const [crates, setCrates] = useState<StorageCrate[]>([]);
  const [storageTrays, setStorageTrays] = useState<ProductTray[]>([]);
  const [aql, setAql] = useState<AqlStatus | null>(null);
  const [aqlOpen, setAqlOpen] = useState(false);
  const [aqlOutcome, setAqlOutcome] = useState<"PASS" | "FAIL">("PASS");
  const [aqlSamples, setAqlSamples] = useState<Set<string>>(new Set());
  const [aqlVials, setAqlVials] = useState<Record<string, number>>({});
  const [aqlRemarks, setAqlRemarks] = useState("");
  const [aqlPassword, setAqlPassword] = useState("");
  const [aqlSubmitting, setAqlSubmitting] = useState(false);
  const [undoTarget, setUndoTarget] = useState<AqlCheck | null>(null);
  const [undoPassword, setUndoPassword] = useState("");
  const [undoSubmitting, setUndoSubmitting] = useState(false);
  const [trayDrafts, setTrayDrafts] = useState<Record<string, {
    quantity: string;
    creationDate: string;
    expirationDate: string;
    inspectionStatus: NonNullable<ProductTray["inspectionStatus"]>;
    crateId: string;
    reason: string;
  }>>({});
  const [auditOpen, setAuditOpen] = useState(false);
  const [holdLimitOpen, setHoldLimitOpen] = useState(false);
  const [holdLimitInput, setHoldLimitInput] = useState("");
  const [holdLimitReason, setHoldLimitReason] = useState("");
  const [holdLimitSaving, setHoldLimitSaving] = useState(false);
  const canIssueTrays = can(currentUser, "binder.create") || can(currentUser, "barcode.manage");
  const canEditTray = can(currentUser, "binder.edit") || can(currentUser, "barcode.manage");
  const canEditHoldLimit = can(currentUser, "binder.edit");
  const canReissueTrayLabels = can(currentUser, "barcode.manage");
  const canViewAudit = can(currentUser, "audit.view");
  const isQa = Boolean(currentUser?.roles?.includes("QA"));
  const isAdmin = Boolean(currentUser?.roles?.includes("ADMIN"));
  const binderById = useMemo(
    () => new Map(binders.map((binder) => [binder.id, binder])),
    [binders]
  );
  const crateProducts = useMemo(() => {
    const summaries = new Map<string, CrateProductSummary>(
      crates.map((crate) => [crate.id, {
        trayCount: 0,
        productNames: new Set<string>(),
        hasMixedProducts: false,
        hasUnverifiedProduct: false,
      }])
    );
    storageTrays.forEach((tray) => {
      if (!tray.crateId) return;
      const summary = summaries.get(tray.crateId);
      if (!summary) return;
      summary.trayCount += 1;
      const binder = binderById.get(tray.binderId);
      const productKey = getProductIdentityKey(binder);
      if (!productKey) {
        summary.hasUnverifiedProduct = true;
      } else if (!summary.productKey) {
        summary.productKey = productKey;
      } else if (summary.productKey !== productKey) {
        summary.hasMixedProducts = true;
      }
      if (binder?.productName) summary.productNames.add(binder.productName);
    });
    return summaries;
  }, [binders, binderById, crates, storageTrays]);

  const updateTrayDraft = (tray: ProductTray, patch: Partial<NonNullable<typeof trayDrafts[string]>>) => {
    setTrayDrafts((current) => {
      const previous = current[tray.id] || {
        quantity: String(tray.quantity ?? 0),
        creationDate: tray.creationDate || tray.createdAt.slice(0, 10),
        expirationDate: tray.expirationDate || "",
        inspectionStatus: tray.inspectionStatus || "UNINSPECTED",
        crateId: tray.crateId || "",
        reason: "",
      };
      return { ...current, [tray.id]: { ...previous, ...patch } };
    });
  };

  const saveTrayDetails = async (tray: ProductTray) => {
    if (!currentUser) return;
    const draft = trayDrafts[tray.id] || {
      quantity: String(tray.quantity ?? 0),
      creationDate: tray.creationDate || tray.createdAt.slice(0, 10),
      expirationDate: tray.expirationDate || "",
      inspectionStatus: tray.inspectionStatus || "UNINSPECTED",
      crateId: tray.crateId || "",
      reason: "",
    };
    const response = await bindersClient.updateTrayStorage(tray.id, {
      quantity: Number(draft.quantity),
      creationDate: draft.creationDate,
      expirationDate: draft.expirationDate || undefined,
      inspectionStatus: draft.inspectionStatus,
      crateId: draft.crateId || undefined,
    }, draft.reason);
    if (!response.ok || !response.data) {
      setFeedback({ type: "error", message: response.error?.message || "Could not save tray details." });
      return;
    }
    const updatedTray = response.data.tray;
    setStorageTrays((current) => current.map((item) => item.id === tray.id ? updatedTray : item));
    setFeedback({ type: "success", message: `Tray ${tray.trayNumber} details saved.` });
    setRefreshVersion((version) => version + 1);
  };

  useEffect(() => {
    let active = true;
    Promise.all([
      bindersClient.getBinderDetailBootstrap(getRouteBinderId() || undefined),
      mastersClient.getBarcodeFormats(),
      mastersClient.getStorageHierarchy(),
    ])
      .then(([binderResponse, formatResponse, hierarchyResponse]) => {
        if (!active) return;
        if (!binderResponse.ok || !binderResponse.data) {
          throw new Error(binderResponse.error?.message || "Unable to load binders.");
        }
        setBinders(binderResponse.data.binders);
        const initialId = binderResponse.data.trace?.binder.id || "";
        bootstrappedTraceId.current = initialId || null;
        setSelectedId(initialId);
        setTrace(binderResponse.data.trace);
        if (binderResponse.data.trace) {
          setTrayCountInput("");
          setCapacityInput(String(
            binderResponse.data.trace.binder.trayCount ||
            Math.max(binderResponse.data.trace.trays.length + 1, 1)
          ));
        }
        if (formatResponse.ok && formatResponse.data) {
          setSymbology(formatResponse.data.find((item) => item.entity === "TRAY")?.symbology || "CODE128");
        } else {
          setFeedback({
            type: "error",
            message: formatResponse.error?.message || "Could not load barcode format configuration.",
          });
        }
        if (hierarchyResponse.ok && hierarchyResponse.data) {
          setCrates(hierarchyResponse.data.crates.filter((crate) => crate.active));
          setStorageTrays(hierarchyResponse.data.trays);
        }
      })
      .catch((error: unknown) => {
        if (active) setFeedback({ type: "error", message: error instanceof Error ? error.message : String(error) });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedId) {
      setTrace(null);
      return;
    }
    if (bootstrappedTraceId.current === selectedId && refreshVersion === 0) {
      bootstrappedTraceId.current = null;
      return;
    }

    let active = true;
    setTrace(null);
    bindersClient.getBinderTrace(selectedId)
      .then((response) => {
        if (!active) return;
        if (!response.ok || !response.data) {
          throw new Error(response.error?.message || "Unable to load batch and tray history.");
        }
        setTrace(response.data);
        setTrayCountInput("");
        setCapacityInput(String(
          response.data.binder.trayCount ||
          Math.max(response.data.trays.length + 1, 1)
        ));
        setFeedback(null);
      })
      .catch((error: unknown) => {
        if (active) setFeedback({ type: "error", message: error instanceof Error ? error.message : String(error) });
      });
    return () => {
      active = false;
    };
  }, [selectedId, refreshVersion]);

  useEffect(() => {
    if (!selectedId) {
      setAql(null);
      return;
    }
    let active = true;
    aqlClient.getStatus(selectedId)
      .then((response) => {
        if (!active) return;
        setAql(response.ok && response.data ? response.data : null);
      })
      .catch(() => {
        if (active) setAql(null);
      });
    return () => {
      active = false;
    };
  }, [selectedId, refreshVersion]);

  const targetTrayId = getRouteTrayId();
  const trayCapacity = trace?.binder.trayCount ?? Number(capacityInput);
  const remainingTraySlots = trace ? Math.max(0, trayCapacity - trace.trays.length) : 0;
  const trayProductKey = trace ? getProductIdentityKey(trace.binder) : undefined;

  useEffect(() => {
    if (!trace || !targetTrayId) return;
    if (!trace.trays.some((tray) => tray.id === targetTrayId)) {
      setFeedback({ type: "error", message: "The requested tray is not issued for this batch." });
      return;
    }
    document.getElementById(`tray-card-${targetTrayId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [trace, targetTrayId]);

  const actorNames = useMemo(
    () => new Map(trace?.actors.map((actor) => [actor.userId, actor.fullName]) || []),
    [trace?.actors]
  );
  const currentStage = trace?.stages.find((stage) => stage.id === trace.binder.stageId);
  const legacyTrayBarcodeCount = trace?.trays.filter((tray) => /^BND-/i.test(tray.barcode)).length ?? 0;

  const openHoldLimitDialog = () => {
    setHoldLimitInput(trace?.binder.holdLimitMinutes != null ? String(trace.binder.holdLimitMinutes) : "");
    setHoldLimitReason("");
    setHoldLimitOpen(true);
  };

  const saveHoldLimit = async () => {
    if (!trace || !currentUser) return;
    const raw = holdLimitInput.trim();
    const minutes = raw === "" ? null : Number(raw);
    if (minutes !== null && (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 525600)) {
      setFeedback({ type: "error", message: "Enter a whole number of minutes between 1 and 525600, or leave blank to use standard rules." });
      return;
    }
    setHoldLimitSaving(true);
    setFeedback(null);
    try {
      const response = await bindersClient.updateHoldLimit(
        trace.binder.id,
        minutes,
        holdLimitReason.trim(),
        trace.binder.version,
      );
      if (!response.ok || !response.data) {
        setFeedback({ type: "error", message: response.error?.message || "Could not update the hold-time limit." });
        return;
      }
      setBinders((current) =>
        current.map((item) => (item.id === trace.binder.id ? response.data!.binder : item))
      );
      setHoldLimitOpen(false);
      setFeedback({
        type: "success",
        message:
          minutes === null
            ? "Hold-time override cleared — standard workflow rules now apply to this batch."
            : `Hold-time limit for this batch set to ${minutes} minutes.`,
      });
      setRefreshVersion((version) => version + 1);
    } catch (error) {
      setFeedback({ type: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      setHoldLimitSaving(false);
    }
  };

  const issueTrayLabels = async () => {
    if (!trace || !currentUser) return;
    setIssuing(true);
    setFeedback(null);
    try {
      const response = await bindersClient.issueTrayBarcodes(
        trace.binder.id,
        Number(trayCountInput),
        reason,
        Number(capacityInput)
      );
      if (!response.ok || !response.data) {
        setFeedback({ type: "error", message: response.error?.message || "Could not issue tray labels." });
        return;
      }
      setReason("");
      setBinders((current) =>
        current.map((item) => item.id === trace.binder.id ? response.data!.binder : item)
      );
      setFeedback({
        type: "success",
        message: `${response.data.trays.length} tray labels are registered. Tray-level history starts from label issuance.`,
      });
      setRefreshVersion((version) => version + 1);
    } catch (error) {
      setFeedback({ type: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      setIssuing(false);
    }
  };

  const reissueLegacyTrayLabels = async () => {
    if (!trace || !currentUser || !canReissueTrayLabels || reissueReason.trim().length < 5) return;
    reissueIdempotencyKey.current ??= createIdempotencyKey();
    setReissuing(true);
    setFeedback(null);
    try {
      const response = await bindersClient.reissueLegacyTrayBarcodes(
        trace.binder.id,
        reissueReason.trim(),
        reissueIdempotencyKey.current,
      );
      if (!response.ok || !response.data) {
        if (response.error?.code !== "NETWORK_ERROR" && response.error?.code !== "INVALID_RESPONSE") {
          reissueIdempotencyKey.current = null;
        }
        setFeedback({ type: "error", message: response.error?.message || "Could not reissue the legacy tray labels." });
        return;
      }

      reissueIdempotencyKey.current = null;
      setReissueOpen(false);
      setReissueReason("");
      setFeedback({
        type: "success",
        message: `${response.data.reissuedCount} legacy tray barcode(s) reissued. Download and print the updated A4 labels before using them.`,
      });
      setRefreshVersion((version) => version + 1);
    } catch (error) {
      setFeedback({ type: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      setReissuing(false);
    }
  };

  const downloadPdf = async () => {
    if (!trace?.trays.length) return;
    setPrinting(true);
    setFeedback(null);
    try {
      const count = trace.trays.length;
      await downloadTrayLabelsA4Pdf(
        trace.trays.map((tray) => ({
          code: tray.barcode,
          trayNumber: tray.trayNumber,
          trayCount: count,
          productName: trace.binder.productName,
          strength: trace.binder.strength,
          lotNo: trace.binder.lotNo,
          batchNo: trace.binder.batchNo,
          quantity: tray.quantity ?? 0,
          inspectionStatus: tray.inspectionStatus ?? "UNINSPECTED",
          creationDate: tray.creationDate || tray.createdAt.slice(0, 10),
          expirationDate: tray.expirationDate,
        })),
        `${trace.binder.batchNo}-tray-labels.pdf`
      );
      setFeedback({ type: "success", message: `A4 PDF created with ${count} scannable tray labels.` });
    } catch (error) {
      setFeedback({ type: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      setPrinting(false);
    }
  };

  const openAqlDialog = () => {
    const suggested = aql?.eligibility.suggestedSampleTrayIds ?? [];
    setAqlOutcome("PASS");
    setAqlSamples(new Set(suggested));
    setAqlVials(Object.fromEntries(suggested.map((trayId) => [trayId, 0])));
    setAqlRemarks("");
    setAqlPassword("");
    setAqlOpen(true);
  };

  const toggleAqlSample = (trayId: string) => {
    setAqlSamples((current) => {
      const next = new Set(current);
      if (next.has(trayId)) {
        next.delete(trayId);
        setAqlVials((vials) => {
          const copy = { ...vials };
          delete copy[trayId];
          return copy;
        });
      } else {
        next.add(trayId);
        setAqlVials((vials) => ({ ...vials, [trayId]: vials[trayId] ?? 0 }));
      }
      return next;
    });
  };

  const submitAqlCheck = async () => {
    if (!trace || !currentUser) return;
    setAqlSubmitting(true);
    setFeedback(null);
    try {
      const response = await aqlClient.createCheck({
        binderId: trace.binder.id,
        outcome: aqlOutcome,
        samples: Array.from(aqlSamples).map((trayId) => ({
          trayId,
          vialsTaken: Number.isSafeInteger(aqlVials[trayId]) ? aqlVials[trayId] : 0,
        })),
        remarks: aqlRemarks.trim() || undefined,
        password: aqlPassword,
      });
      if (!response.ok || !response.data) {
        setFeedback({ type: "error", message: response.error?.message || "Could not record the AQL check." });
        return;
      }
      setAqlOpen(false);
      setAqlPassword("");
      setFeedback({
        type: "success",
        message:
          response.data.check.outcome === "FAIL"
            ? `AQL FAIL signed — ${response.data.check.traysAffected} tray(s) marked uninspected.`
            : `AQL PASS signed — ${response.data.check.sampledTrays.reduce((sum, tray) => sum + tray.vialsTaken, 0)} vial(s) recorded as diluted.`,
      });
      setRefreshVersion((version) => version + 1);
    } catch (error) {
      setFeedback({ type: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      setAqlSubmitting(false);
    }
  };

  const submitAqlUndo = async () => {
    if (!undoTarget) return;
    setUndoSubmitting(true);
    setFeedback(null);
    try {
      const response = await aqlClient.undoCheck(undoTarget.id, undoPassword);
      if (!response.ok || !response.data) {
        setFeedback({ type: "error", message: response.error?.message || "Could not undo the AQL check." });
        return;
      }
      setUndoTarget(null);
      setUndoPassword("");
      setFeedback({ type: "success", message: "AQL check undone; tray inspection state restored." });
      setRefreshVersion((version) => version + 1);
    } catch (error) {
      setFeedback({ type: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      setUndoSubmitting(false);
    }
  };

  return (
    <AppLayout>
      <main className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6">
        <header className="flex flex-col gap-4 rounded-xl bg-surface-container-lowest p-6 shadow-sm md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-sm text-on-surface-variant">Binder Details / Tray labels</p>
            <h1 className="mt-1 text-2xl font-semibold text-on-surface">Batch and tray tracking</h1>
          </div>
          <label className="flex min-w-64 flex-col gap-1 text-sm font-medium text-on-surface">
            Select binder / batch
            <select
              value={selectedId}
              onChange={(event) => setSelectedId(event.target.value)}
              disabled={loading || binders.length === 0}
              className="min-h-11 rounded-lg border border-outline-variant bg-surface px-3 text-on-surface"
            >
              {binders.length === 0 && <option value="">No batches available</option>}
              {binders.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.productName} · {item.lotNo} · {item.batchNo}
                </option>
              ))}
            </select>
          </label>
          {canViewAudit && trace && (
            <button
              type="button"
              onClick={() => setAuditOpen(true)}
              className="min-h-11 rounded-lg border border-outline-variant px-4 py-2 text-sm font-semibold text-on-surface hover:bg-surface-container"
            >
              Audit Trail
            </button>
          )}
        </header>

        {feedback && (
          <div
            role={feedback.type === "error" ? "alert" : "status"}
            className={`rounded-lg border p-3 text-sm ${
              feedback.type === "error"
                ? "border-error/30 bg-error-container text-on-error-container"
                : "border-emerald-300 bg-emerald-50 text-emerald-900"
            }`}
          >
            {feedback.message}
          </div>
        )}

        {loading ? (
          <section className="rounded-xl bg-surface-container-lowest p-6 text-on-surface-variant">
            Loading batches…
          </section>
        ) : !trace ? (
          <section className="rounded-xl bg-surface-container-lowest p-6 text-on-surface-variant">
            No binder is available. Create a batch first, then issue tray labels in batches up to its configured capacity.
          </section>
        ) : (
          <>
            <section className="grid gap-4 rounded-xl bg-surface-container-lowest p-6 shadow-sm sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <p className="text-xs uppercase tracking-wide text-on-surface-variant">Product</p>
                <p className="mt-1 font-semibold text-on-surface">{trace.binder.productName}</p>
                <p className="text-sm text-on-surface-variant">{trace.binder.strength}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-on-surface-variant">Lot / Batch</p>
                <p className="mt-1 font-semibold text-on-surface">{trace.binder.lotNo}</p>
                <p className="text-sm text-on-surface-variant">{trace.binder.batchNo}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-on-surface-variant">Tray barcode issuance</p>
                <p className="mt-1 font-semibold text-on-surface">{trace.trays.length} of {trace.binder.trayCount ?? "—"} labels issued</p>
                <p className="text-sm text-on-surface-variant">{remainingTraySlots} capacity remaining</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-on-surface-variant">Batch phase summary</p>
                <p className="mt-1 font-semibold text-on-surface">
                  {trace.binder.stageSummary || currentStage?.name || trace.binder.stageId}
                </p>
                <p className="text-sm text-on-surface-variant">
                  Created {fmtDateTime(trace.binder.createdAt)}
                </p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-on-surface-variant">Hold-time limit</p>
                <p className="mt-1 font-semibold text-on-surface">
                  {trace.binder.holdLimitMinutes != null
                    ? `${trace.binder.holdLimitMinutes.toLocaleString()} min override`
                    : "Standard rules"}
                </p>
                <p className="text-sm text-on-surface-variant">
                  {trace.binder.holdLimitMinutes != null
                    ? "Custom limit for this batch"
                    : "Workflow hold-time rules apply"}
                </p>
                {canEditHoldLimit && (
                  <button
                    type="button"
                    onClick={openHoldLimitDialog}
                    className="mt-2 min-h-9 rounded-lg border border-outline-variant px-3 text-xs font-semibold text-on-surface-variant hover:border-primary hover:text-primary"
                  >
                    {trace.binder.holdLimitMinutes != null ? "Edit override" : "Set override"}
                  </button>
                )}
              </div>
            </section>

            <section className="rounded-xl bg-surface-container-lowest p-6 shadow-sm">
              <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                <div>
                  <h2 className="text-lg font-semibold text-on-surface">Tray barcode labels</h2>
                  <p className="mt-1 max-w-2xl text-sm text-on-surface-variant">
                    The A4 PDF has one label per tray with both a camera-readable QR code and a Code 128 barcode.
                    Quantity, creation and expiration dates, inspection status, and crate assignment are maintained per tray.
                    Barcode values are read-only after issuance unless an Admin reissues legacy tray labels with a reason. Print updated labels immediately after reissue.
                  </p>
                  {canEditTray && (
                    <p className="mt-2 text-xs text-on-surface-variant">
                      Crates show their current tray count and product. Empty crates or crates holding this same product can be selected; incompatible crates are disabled.
                    </p>
                  )}
                </div>
                {trace.trays.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={downloadPdf}
                      disabled={printing}
                      className="min-h-11 rounded-lg bg-primary px-4 py-2 font-semibold text-on-primary disabled:opacity-50"
                    >
                      {printing ? "Creating PDF…" : `Download ${trace.trays.length} tray labels (A4 PDF)`}
                    </button>
                    {canReissueTrayLabels && legacyTrayBarcodeCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          reissueIdempotencyKey.current = createIdempotencyKey();
                          setReissueReason("");
                          setReissueOpen(true);
                        }}
                        disabled={reissuing}
                        className="min-h-11 rounded-lg border border-error/50 px-4 py-2 font-semibold text-error disabled:opacity-50"
                      >
                        Reissue {legacyTrayBarcodeCount} legacy label(s)
                      </button>
                    )}
                  </div>
                )}
              </div>

              {trace.trays.length > 0 && (
                <>
                  {trace.binder.unitBarcodes?.length ? (
                    <p className="mt-3 text-xs text-on-surface-variant">
                      This older batch has {trace.binder.unitBarcodes.length} legacy unit codes; they remain lookup-only and are not treated as tray IDs.
                    </p>
                  ) : null}
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {trace.trays.map((tray) => {
                      const stage = trace.stages.find((item) => item.id === tray.stageId);
                      const trayEvents = trace.events.filter((event) => event.trayId === tray.id);
                      const draft = trayDrafts[tray.id];
                      const creationDate = draft?.creationDate ?? tray.creationDate ?? tray.createdAt.slice(0, 10);
                      const expirationDate = draft?.expirationDate ?? tray.expirationDate ?? "";
                      const inspectionStatus = draft?.inspectionStatus ?? tray.inspectionStatus ?? "UNINSPECTED";
                      const crateId = draft?.crateId ?? tray.crateId ?? "";
                      const quantity = draft?.quantity ?? String(tray.quantity ?? 0);
                      return (
                        <article
                          id={`tray-card-${tray.id}`}
                          key={tray.id}
                          className={`rounded-lg border p-4 ${targetTrayId === tray.id ? "border-primary ring-2 ring-primary/30" : "border-outline-variant"}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h3 className="font-semibold text-on-surface">Tray {tray.trayNumber} of {trace.binder.trayCount ?? trace.trays.length}</h3>
                              <p className="mt-1 font-mono text-xs text-on-surface-variant">{tray.barcode}</p>
                            </div>
                            <span className="rounded-full bg-primary-container/20 px-2 py-1 text-xs font-medium text-primary">
                              {stage?.name || tray.stageId}
                            </span>
                          </div>
                          <div className="mt-3 flex min-h-20 items-center justify-center overflow-hidden rounded bg-white p-2">
                            <BarcodePreview value={tray.barcode} symbology={symbology} />
                          </div>
                          <p className="mt-2 text-xs text-on-surface-variant">
                            Quantity {quantity} · {inspectionStatus === "INSPECTED" ? "Inspected" : "Uninspected"} ·
                            {" "}Created {creationDate} · Expires {expirationDate || "not set"}
                          </p>
                          <p className="mt-2 text-xs text-on-surface-variant">
                            Location {tray.locationId || "not recorded"} · Equipment {tray.equipmentId || "not recorded"}
                          </p>
                          <div className="mt-3 space-y-3 rounded-lg bg-surface-container-low p-3">
                                <div className="grid gap-3 sm:grid-cols-2">
                                  <label className="text-xs font-semibold text-on-surface-variant">
                                    Product quantity in tray
                                    <input type="number" min={0} step={1} value={quantity}
                                      onChange={(event) => updateTrayDraft(tray, { quantity: event.target.value })}
                                      disabled={!canEditTray}
                                      className="mt-1 min-h-10 w-full rounded border border-outline-variant bg-surface px-2 text-sm text-on-surface" />
                                  </label>
                                  <label className="text-xs font-semibold text-on-surface-variant">
                                    Inspection
                                    <select value={inspectionStatus}
                                      onChange={(event) => updateTrayDraft(tray, { inspectionStatus: event.target.value as NonNullable<ProductTray["inspectionStatus"]> })}
                                      disabled={!canEditTray}
                                      className="mt-1 min-h-10 w-full rounded border border-outline-variant bg-surface px-2 text-sm text-on-surface">
                                      <option value="UNINSPECTED">Uninspected</option>
                                      <option value="PARTIALLY_INSPECTED">Partially Inspected</option>
                                      <option value="INSPECTED">Inspected</option>
                                    </select>
                                  </label>
                                  <label className="text-xs font-semibold text-on-surface-variant">
                                    Creation date
                                    <input type="date" value={creationDate}
                                      onChange={(event) => updateTrayDraft(tray, { creationDate: event.target.value })}
                                      disabled={!canEditTray}
                                      className="mt-1 min-h-10 w-full rounded border border-outline-variant bg-surface px-2 text-sm text-on-surface" />
                                  </label>
                                  <label className="text-xs font-semibold text-on-surface-variant">
                                    Expiration date
                                    <input type="date" value={expirationDate}
                                      onChange={(event) => updateTrayDraft(tray, { expirationDate: event.target.value })}
                                      disabled={!canEditTray}
                                      className="mt-1 min-h-10 w-full rounded border border-outline-variant bg-surface px-2 text-sm text-on-surface" />
                                  </label>
                                  <label className="text-xs font-semibold text-on-surface-variant sm:col-span-2">
                                    Crate
                                    <select value={crateId}
                                      onChange={(event) => updateTrayDraft(tray, { crateId: event.target.value })}
                                      disabled={!canEditTray}
                                      className="mt-1 min-h-10 w-full rounded border border-outline-variant bg-surface px-2 text-sm text-on-surface">
                                      <option value="">Not in a crate</option>
                                      {crates.map((crate) => {
                                        const summary = crateProducts.get(crate.id);
                                        const compatible = Boolean(trayProductKey)
                                          && !summary?.hasMixedProducts
                                          && !summary?.hasUnverifiedProduct
                                          && (!summary?.productKey || summary.productKey === trayProductKey);
                                        const isCurrentCrate = crate.id === tray.crateId;
                                        const contents = !summary?.trayCount
                                          ? "Empty"
                                          : summary.hasMixedProducts
                                            ? "Mixed products"
                                            : summary.hasUnverifiedProduct
                                              ? "Unverified product"
                                              : Array.from(summary.productNames).join(", ") || "Product unavailable";
                                        return (
                                          <option key={crate.id} value={crate.id} disabled={!compatible && !isCurrentCrate}>
                                            {crate.code} · {crate.barcode} · {summary?.trayCount ?? 0} tray(s) · {contents}{compatible ? "" : " · incompatible"}
                                          </option>
                                        );
                                      })}
                                    </select>
                                  </label>
                                </div>
                                {canEditTray && (
                                  <div className="flex flex-col gap-2 sm:flex-row">
                                    <input aria-label="Reason for tray change" minLength={5}
                                      placeholder="Reason for change (at least 5 characters)"
                                      value={draft?.reason ?? ""}
                                      onChange={(event) => updateTrayDraft(tray, { reason: event.target.value })}
                                      className="min-h-10 flex-1 rounded border border-outline-variant bg-surface px-3 text-sm text-on-surface" />
                                    <button type="button" onClick={() => void saveTrayDetails(tray)}
                                      disabled={(draft?.reason || "").trim().length < 5}
                                      className="min-h-10 rounded bg-primary px-4 text-sm font-semibold text-on-primary disabled:opacity-50">
                                      Save tray
                                    </button>
                                  </div>
                                )}
                          </div>
                          <details className="mt-3 border-t border-outline-variant pt-2">
                            <summary className="cursor-pointer text-sm font-medium text-primary">
                              {trayEvents.length} tray movement events
                            </summary>
                            {trayEvents.length ? (
                              <ol className="mt-2 space-y-2">
                                {trayEvents.map((event) => (
                                  <li key={event.id} className="border-l-2 border-primary/30 pl-2 text-xs">
                                    <div className="flex flex-wrap justify-between gap-1">
                                      <strong>{event.type} · {trace.stages.find((item) => item.id === event.stageId)?.name || event.stageId}</strong>
                                      <time>{fmtDateTime(event.at)}</time>
                                    </div>
                                    <p className="mt-1 text-on-surface-variant">
                                      {actorNames.get(event.by) || event.by}
                                      {event.remarks ? ` · ${event.remarks}` : ""}
                                    </p>
                                  </li>
                                ))}
                              </ol>
                            ) : (
                              <p className="mt-2 text-xs text-on-surface-variant">No tray-level movement has been recorded.</p>
                            )}
                          </details>
                        </article>
                      );
                    })}
                  </div>
                </>
              )}
              {canIssueTrays && (remainingTraySlots > 0 || trace.binder.trayCount === undefined) && (
                <div className="mt-5 max-w-3xl rounded-lg bg-surface-container-low p-4">
                  <p className="font-semibold text-on-surface">Issue tray barcodes</p>
                  <p className="mt-1 text-sm text-on-surface-variant">
                    Create any number of labels up to the remaining capacity. Issued barcodes remain unchanged unless an authorized reissue is explicitly confirmed.
                  </p>
                  {trace.binder.trayCount === undefined && (
                    <label className="mt-3 flex max-w-sm flex-col gap-1 text-sm font-medium text-on-surface">
                      Maximum tray capacity
                      <input
                        type="number"
                        value={capacityInput}
                        onChange={(event) => setCapacityInput(event.target.value)}
                        min={Math.max(1, trace.trays.length + 1)}
                        max={MAX_TRAYS_PER_BATCH}
                        step={1}
                        className="min-h-10 rounded-lg border border-outline-variant bg-surface px-3"
                      />
                    </label>
                  )}
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="flex flex-col gap-1 text-sm font-medium text-on-surface">
                      Barcodes to create now
                      <input
                        type="number"
                        value={trayCountInput}
                        onChange={(event) => setTrayCountInput(event.target.value)}
                        min={1}
                        max={remainingTraySlots}
                        step={1}
                        className="min-h-10 rounded-lg border border-outline-variant bg-surface px-3"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-sm font-medium text-on-surface">
                      Reason for issuance
                      <input
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        minLength={5}
                        className="min-h-10 rounded-lg border border-outline-variant bg-surface px-3"
                        placeholder="At least 5 characters"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={issueTrayLabels}
                    disabled={issuing || !Number.isSafeInteger(Number(trayCountInput)) || Number(trayCountInput) < 1 || Number(trayCountInput) > remainingTraySlots || (trace.binder.trayCount === undefined && (!Number.isSafeInteger(Number(capacityInput)) || Number(capacityInput) < trace.trays.length + 1 || Number(capacityInput) > MAX_TRAYS_PER_BATCH)) || reason.trim().length < 5}
                    className="mt-3 min-h-10 rounded-lg bg-primary px-4 font-semibold text-on-primary disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {issuing ? "Creating labels…" : `Create ${Number(trayCountInput) || 0} tray barcode(s)`}
                  </button>
                </div>
              )}
              {trace.binder.trayCount !== undefined && remainingTraySlots === 0 && (
                <p className="mt-5 rounded-lg bg-surface-container-low p-4 text-sm text-on-surface-variant">
                  The configured tray capacity is fully issued.
                </p>
              )}
              {!canIssueTrays && trace.trays.length === 0 && (
                <p className="mt-5 rounded-lg bg-surface-container-low p-4 text-sm text-on-surface-variant">
                  No tray labels have been created, and your permissions do not allow issuing barcode labels.
                </p>
              )}
            </section>

            <section className="rounded-xl bg-surface-container-lowest p-6 shadow-sm">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div>
                  <h2 className="text-lg font-semibold text-on-surface">AQL inspection</h2>
                  <p className="mt-1 max-w-2xl text-sm text-on-surface-variant">
                    Acceptance check once every tray of this batch is fully inspected. QA signs each
                    result with password re-entry; sampled vials are recorded as diluted and a failure
                    marks every tray uninspected — undoable only by an Admin.
                  </p>
                </div>
                {isQa && aql?.eligibility.eligible && (
                  <button
                    type="button"
                    onClick={openAqlDialog}
                    className="min-h-11 shrink-0 rounded-lg bg-primary px-4 py-2 font-semibold text-on-primary"
                  >
                    New AQL check
                  </button>
                )}
              </div>

              {aql === null ? (
                <p className="mt-4 text-sm text-on-surface-variant">Loading AQL status…</p>
              ) : (
                <>
                  {!aql.eligibility.eligible && (
                    <p className="mt-4 rounded-lg bg-surface-container-low p-3 text-sm text-on-surface-variant">
                      {aql.eligibility.reason}
                    </p>
                  )}
                  {aql.checks.length === 0 ? (
                    <p className="mt-4 text-sm text-on-surface-variant">No AQL checks recorded for this batch.</p>
                  ) : (
                    <ul className="mt-4 divide-y divide-outline-variant">
                      {aql.checks.map((check) => (
                        <li key={check.id} className="flex flex-col gap-2 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                                check.outcome === "FAIL"
                                  ? "bg-error-container text-on-error-container"
                                  : "bg-emerald-100 text-emerald-900"
                              }`}>
                                {check.outcome === "FAIL" ? "FAIL" : "PASS"}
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
                            <p className="mt-1 text-xs text-on-surface-variant">
                              Samples: trays {check.sampledTrays.map((tray) => `${tray.trayNumber}${tray.vialsTaken > 0 ? ` (${tray.vialsTaken} vial${tray.vialsTaken === 1 ? "" : "s"})` : ""}`).join(", ") || "—"}
                              {check.outcome === "FAIL" ? ` · ${check.traysAffected} tray(s) marked uninspected` : ""}
                              {check.remarks ? ` · ${check.remarks}` : ""}
                            </p>
                            {check.undoneAt && (
                              <p className="mt-0.5 text-xs text-on-surface-variant">
                                Undone {fmtDateTime(check.undoneAt)} by {check.undoneByName}
                              </p>
                            )}
                          </div>
                          {isAdmin && check.outcome === "FAIL" && !check.undoneAt && (
                            <button
                              type="button"
                              onClick={() => {
                                setUndoPassword("");
                                setUndoTarget(check);
                              }}
                              className="min-h-10 shrink-0 rounded-lg border border-error/50 px-3 text-sm font-semibold text-error"
                            >
                              Undo
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </section>

            <section className="rounded-xl bg-surface-container-lowest p-6 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-on-surface">Batch-level history</h2>
                <div className="flex items-center gap-4">
                  <Link
                    href={`/reports/inspection-record?binder=${encodeURIComponent(trace.binder.id)}`}
                    className="text-sm font-semibold text-primary underline"
                  >
                    Cold-room inspection record
                  </Link>
                  <Link
                    href={`/reports/batch-print?binder=${encodeURIComponent(trace.binder.id)}`}
                    className="text-sm font-semibold text-primary underline"
                  >
                    Open complete batch report
                  </Link>
                </div>
              </div>
              {trace.events.filter((event) => !event.trayId).length === 0 ? (
                <p className="mt-3 text-sm text-on-surface-variant">No batch-level events recorded.</p>
              ) : (
                <ol className="mt-4 divide-y divide-outline-variant">
                  {trace.events.filter((event) => !event.trayId).map((event) => (
                    <li key={event.id} className="grid gap-1 py-3 text-sm sm:grid-cols-[12rem_1fr_1fr]">
                      <time className="text-on-surface-variant">{fmtDateTime(event.at)}</time>
                      <span className="font-medium text-on-surface">{event.type}</span>
                      <span className="text-on-surface-variant">
                        By {actorNames.get(event.by) || event.by}
                        {event.remarks ? ` · ${event.remarks}` : ""}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </>
        )}
      </main>
      <Modal
        isOpen={holdLimitOpen}
        onClose={() => {
          if (!holdLimitSaving) setHoldLimitOpen(false);
        }}
        title="Batch hold-time limit"
        subtitle="Override the standard workflow hold-time rule for this batch only."
        maxWidth="md"
      >
        <div className="space-y-4">
          <label className="flex flex-col gap-1 text-sm font-medium text-on-surface">
            Limit in minutes
            <input
              type="number"
              min={1}
              max={525600}
              step={1}
              value={holdLimitInput}
              onChange={(event) => setHoldLimitInput(event.target.value)}
              placeholder="Leave blank to use standard rules"
              className="min-h-11 rounded-lg border border-outline-variant bg-surface px-3 text-sm text-on-surface"
            />
          </label>
          <p className="text-xs text-on-surface-variant">
            Leave blank to clear the override and return this batch to the standard hold-time rules. Values are whole minutes, up to 525,600 (1 year).
          </p>
          <label className="flex flex-col gap-1 text-sm font-medium text-on-surface">
            Reason for change
            <textarea
              value={holdLimitReason}
              onChange={(event) => setHoldLimitReason(event.target.value)}
              minLength={5}
              maxLength={2_000}
              rows={3}
              className="rounded-lg border border-outline-variant bg-surface px-3 py-2"
              placeholder="Explain why this batch needs a custom hold-time limit"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={holdLimitSaving}
              onClick={() => setHoldLimitOpen(false)}
              className="min-h-10 rounded-lg border border-outline-variant px-4 text-sm font-semibold text-on-surface disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={holdLimitSaving || holdLimitReason.trim().length < 5}
              onClick={() => void saveHoldLimit()}
              className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary disabled:opacity-50"
            >
              {holdLimitSaving ? "Saving…" : "Save limit"}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={reissueOpen}
        onClose={() => {
          if (!reissuing) {
            reissueIdempotencyKey.current = null;
            setReissueOpen(false);
          }
        }}
        title="Reissue legacy tray barcodes"
        subtitle="This replaces BND-prefixed tray codes with the dedicated T-prefixed tray format."
        maxWidth="md"
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-error/40 bg-error-container/30 p-4 text-sm text-on-error-container">
            <p className="font-semibold">This will invalidate {legacyTrayBarcodeCount} old tray barcode(s).</p>
            <p className="mt-2">After reissue, old labels will no longer resolve. Download and print the updated A4 labels before using the trays.</p>
          </div>
          <label className="flex flex-col gap-1 text-sm font-medium text-on-surface">
            Reason for reissue
            <textarea
              value={reissueReason}
              onChange={(event) => setReissueReason(event.target.value)}
              minLength={5}
              maxLength={2_000}
              rows={3}
              className="rounded-lg border border-outline-variant bg-surface px-3 py-2"
              placeholder="Explain why these labels need replacement"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={reissuing}
              onClick={() => {
                reissueIdempotencyKey.current = null;
                setReissueOpen(false);
              }}
              className="min-h-10 rounded-lg border border-outline-variant px-4 text-sm font-semibold text-on-surface disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={reissuing || reissueReason.trim().length < 5}
              onClick={() => void reissueLegacyTrayLabels()}
              className="min-h-10 rounded-lg bg-error px-4 text-sm font-semibold text-on-error disabled:opacity-50"
            >
              {reissuing ? "Reissuing…" : "Confirm reissue"}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={aqlOpen}
        onClose={() => {
          if (!aqlSubmitting) setAqlOpen(false);
        }}
        title="Record AQL inspection"
        subtitle="Sign the result with your password. A failure marks every tray of this batch uninspected."
        maxWidth="lg"
      >
        <div className="space-y-4">
          {aqlOutcome === "FAIL" && (
            <div className="rounded-lg border border-error/40 bg-error-container/30 p-4 text-sm text-on-error-container">
              <p className="font-semibold">A failed AQL check marks ALL trays of this batch uninspected.</p>
              <p className="mt-1">This cannot be reversed by QA — only an Admin can undo it.</p>
            </div>
          )}
          <div className="flex gap-2">
            {(["PASS", "FAIL"] as const).map((outcome) => (
              <button
                key={outcome}
                type="button"
                onClick={() => setAqlOutcome(outcome)}
                className={`min-h-10 flex-1 rounded-lg border px-4 text-sm font-semibold ${
                  aqlOutcome === outcome
                    ? outcome === "FAIL"
                      ? "border-error bg-error text-on-error"
                      : "border-primary bg-primary text-on-primary"
                    : "border-outline-variant text-on-surface"
                }`}
              >
                {outcome === "FAIL" ? "Fail" : "Pass"}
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
              {(aql?.eligibility.trays ?? []).map((tray) => (
                <div key={tray.trayId} className="flex items-center gap-2 rounded px-2 py-1 text-sm text-on-surface hover:bg-surface-container-low">
                  <input
                    type="checkbox"
                    checked={aqlSamples.has(tray.trayId)}
                    onChange={() => toggleAqlSample(tray.trayId)}
                  />
                  <span className="flex-1">
                    Tray {tray.trayNumber} · {tray.stageName}
                    <span className="block text-[11px] text-on-surface-variant">
                      {tray.inspectedVialCount ?? "—"} inspected{tray.quantity !== null ? ` / ${tray.quantity} total` : ""}
                    </span>
                  </span>
                  {aqlSamples.has(tray.trayId) && (
                    <label className="flex items-center gap-1 text-xs text-on-surface-variant">
                      Vials
                      <input
                        type="number"
                        min={0}
                        max={tray.inspectedVialCount ?? tray.quantity ?? 10000}
                        step={1}
                        value={aqlVials[tray.trayId] ?? 0}
                        onChange={(event) => {
                          const parsed = Number.parseInt(event.target.value, 10);
                          setAqlVials((vials) => ({
                            ...vials,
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
            Remarks{aqlOutcome === "FAIL" ? " (required)" : " (optional)"}
            <textarea
              value={aqlRemarks}
              onChange={(event) => setAqlRemarks(event.target.value)}
              minLength={aqlOutcome === "FAIL" ? 5 : undefined}
              maxLength={2_000}
              rows={3}
              className="rounded-lg border border-outline-variant bg-surface px-3 py-2"
              placeholder={aqlOutcome === "FAIL" ? "Describe the AQL failure" : "Optional notes"}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-on-surface">
            Confirm with your password
            <input
              type="password"
              value={aqlPassword}
              onChange={(event) => setAqlPassword(event.target.value)}
              autoComplete="current-password"
              className="min-h-10 rounded-lg border border-outline-variant bg-surface px-3"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={aqlSubmitting}
              onClick={() => setAqlOpen(false)}
              className="min-h-10 rounded-lg border border-outline-variant px-4 text-sm font-semibold text-on-surface disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={
                aqlSubmitting ||
                aqlSamples.size === 0 ||
                aqlPassword.length === 0 ||
                (aqlOutcome === "FAIL" && aqlRemarks.trim().length < 5)
              }
              onClick={() => void submitAqlCheck()}
              className={`min-h-10 rounded-lg px-4 text-sm font-semibold text-on-primary disabled:opacity-50 ${
                aqlOutcome === "FAIL" ? "bg-error" : "bg-primary"
              }`}
            >
              {aqlSubmitting ? "Signing…" : `Sign ${aqlOutcome === "FAIL" ? "failure" : "pass"}`}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={undoTarget !== null}
        onClose={() => {
          if (!undoSubmitting) setUndoTarget(null);
        }}
        title="Undo failed AQL check"
        subtitle="Restores the inspection state every tray had before this failure was signed."
        maxWidth="md"
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-error/40 bg-error-container/30 p-4 text-sm text-on-error-container">
            <p className="font-semibold">This restores {undoTarget?.traysAffected ?? 0} tray(s) to their pre-failure inspection state.</p>
            <p className="mt-1">The undo itself is recorded in the audit trail and cannot be repeated.</p>
          </div>
          <label className="flex flex-col gap-1 text-sm font-medium text-on-surface">
            Confirm with your Admin password
            <input
              type="password"
              value={undoPassword}
              onChange={(event) => setUndoPassword(event.target.value)}
              autoComplete="current-password"
              className="min-h-10 rounded-lg border border-outline-variant bg-surface px-3"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={undoSubmitting}
              onClick={() => setUndoTarget(null)}
              className="min-h-10 rounded-lg border border-outline-variant px-4 text-sm font-semibold text-on-surface disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={undoSubmitting || undoPassword.length === 0}
              onClick={() => void submitAqlUndo()}
              className="min-h-10 rounded-lg bg-error px-4 text-sm font-semibold text-on-error disabled:opacity-50"
            >
              {undoSubmitting ? "Undoing…" : "Confirm undo"}
            </button>
          </div>
        </div>
      </Modal>

      {canViewAudit && trace && (
        <RecordAuditDrawer
          isOpen={auditOpen}
          onClose={() => setAuditOpen(false)}
          entityId={trace.binder.id}
          entityType="BINDER"
          entityTitle={`${trace.binder.productName} · ${trace.binder.lotNo} · ${trace.binder.batchNo}`}
        />
      )}
    </AppLayout>
  );
}
