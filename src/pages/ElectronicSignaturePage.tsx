"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import AppLayout from "@/components/layout/AppLayout";
import { useSession } from "@/services/session";
import { can } from "@/services/permission";
import { bindersClient } from "@/services/binders-client";
import { signaturesClient, type BinderSignaturesResponse } from "@/services/signatures-client";
import { configClient } from "@/services/config-client";
import { fmtDateTimeFull } from "@/services/format";
import type { Binder, ESignMeaning, Signature, WorkflowStage } from "@/domain/types";

const MEANINGS: Array<{ value: ESignMeaning; label: string; description: string; permission: string }> = [
  { value: "INITIATOR", label: "Initiator", description: "Authorship & Custody Transfer Verification", permission: "sign.initiator" },
  { value: "REVIEW", label: "Review", description: "Technical Compliance & Verification", permission: "sign.review" },
  { value: "APPROVAL", label: "Approval", description: "Quality Disposition Release Authority", permission: "sign.approval" },
];

function binderIdFromHash(): string | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash;
  const queryIndex = hash.indexOf("?");
  if (queryIndex === -1) return null;
  return new URLSearchParams(hash.slice(queryIndex + 1)).get("binderId");
}

export default function ElectronicSignatureDialogPage() {
  const { currentUser } = useSession();
  const [binders, setBinders] = useState<Binder[]>([]);
  const [stages, setStages] = useState<WorkflowStage[]>([]);
  const [binderId, setBinderId] = useState<string>("");
  const [meaning, setMeaning] = useState<ESignMeaning | null>(null);
  const [consent, setConsent] = useState(false);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState<string | null>(null);
  const [signState, setSignState] = useState<BinderSignaturesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [bindersRes, stagesRes] = await Promise.all([
        bindersClient.getBinders(),
        configClient.getWorkflowStages(),
      ]);
      if (cancelled) return;
      if (bindersRes.ok && bindersRes.data) {
        const list = bindersRes.data;
        setBinders(list);
        const fromHash = binderIdFromHash();
        const initial = fromHash && list.some((b) => b.id === fromHash) ? fromHash : list[0]?.id ?? "";
        setBinderId(initial);
      }
      if (stagesRes.ok && stagesRes.data) setStages(stagesRes.data.stages);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadSignState = useCallback(async (id: string) => {
    if (!id) {
      setSignState(null);
      return;
    }
    const res = await signaturesClient.getBinderSignatures(id);
    setSignState(res.ok && res.data ? res.data : null);
  }, []);

  useEffect(() => {
    void loadSignState(binderId);
    setMeaning(null);
    setConsent(false);
    setPassword("");
    setError("");
    setSuccess(null);
  }, [binderId, loadSignState]);

  const binder = useMemo(() => binders.find((b) => b.id === binderId) ?? null, [binders, binderId]);
  const stageName = useMemo(
    () => stages.find((s) => s.id === binder?.stageId)?.name ?? binder?.stageId ?? "—",
    [stages, binder],
  );

  const permittedMeanings = useMemo(
    () =>
      MEANINGS.filter((m) => currentUser && can(currentUser, m.permission)).map((m) => m.value),
    [currentUser],
  );

  const selectedStep = signState?.route.steps.find((s) => s.meaning === meaning) ?? null;
  const canSubmit =
    Boolean(binder) &&
    Boolean(meaning) &&
    consent &&
    password.length > 0 &&
    !submitting &&
    Boolean(selectedStep && !selectedStep.signed);

  const handleSign = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!binder || !meaning || submitting) return;
    setSubmitting(true);
    setError("");
    setSuccess(null);
    const res = await signaturesClient.signBinder(binder.id, meaning, password);
    setSubmitting(false);
    if (res.ok) {
      setSuccess(
        `Signature applied: ${currentUser?.fullName ?? "Signer"} • ${fmtDateTimeFull(new Date())} • ${meaning}`,
      );
      setPassword("");
      setConsent(false);
      await loadSignState(binder.id);
    } else {
      setError(res.error?.message || "Signature could not be applied.");
    }
  };

  const initials = (currentUser?.fullName ?? "?")
    .split(/\s+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <AppLayout screenCode="S04">
      <div className="flex flex-col w-full pb-space-xl">
{/*  Top Banner / Operational Context Header  */}
<section className="mb-space-lg">
<div className="flex flex-col lg:flex-row lg:items-center justify-between gap-space-md p-space-lg rounded-xl bg-surface-container-lowest shadow-sm">
<div className="flex flex-col gap-space-xs">
<div className="flex items-center gap-space-sm flex-wrap">
<span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-secondary-container text-on-secondary-container font-label-md text-label-sm font-semibold">
<span className="material-symbols-outlined text-[15px]">verified</span>
            21 CFR §11.50 Manifestation Standard
          </span>
<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface-container-high text-on-surface-variant font-label-sm text-[11px] font-mono">
<span className="w-1.5 h-1.5 rounded-full bg-secondary"></span>
            {signState?.route.complete ? "Sign-off complete — record locked" : "Sign route in progress"}
          </span>
</div>
<h1 className="font-headline-lg text-headline-lg text-primary tracking-tight mt-1">
          S04 Electronic Signature Ceremony
        </h1>
<p className="font-body-md text-body-md text-on-surface-variant max-w-4xl">
          Cryptographically bound electronic signatures for batch release and custody handover. Compliant with FDA 21 CFR Part 11 §11.50 (printed name, date/time, meaning) and §11.200 (signature components).
        </p>
</div>
{/*  Binder Selector  */}
<div className="flex flex-col gap-space-xs self-start lg:self-auto min-w-[280px]">
<label className="font-caption text-caption text-on-surface-variant uppercase font-semibold" htmlFor="binderSelect">
            Target Batch / Binder
          </label>
<select
  className="h-11 px-3 rounded-lg bg-surface-container-lowest text-on-surface font-body-md shadow-sm focus:outline-none focus:ring-2 focus:ring-primary"
  disabled={loading || binders.length === 0}
  id="binderSelect"
  onChange={(event) => setBinderId(event.target.value)}
  value={binderId}
>
{binders.length === 0 && <option value="">No binders available</option>}
{binders.map((b) => (
<option key={b.id} value={b.id}>
                {b.productName} — Lot {b.lotNo} / Batch {b.batchNo}
              </option>
))}
</select>
{binder?.locked && (
<span className="font-caption text-caption text-error font-semibold">This record is locked — signatures are read-only.</span>
)}
</div>
</div>
</section>
{/*  Main Grid  */}
<div className="grid grid-cols-1 xl:grid-cols-12 gap-space-lg items-start">
{/*  LEFT: Signing Dialog  */}
<div className="xl:col-span-7 flex flex-col gap-space-lg">
<div className="rounded-xl bg-surface-container-lowest shadow-md overflow-hidden relative">
<div className="h-1.5 w-full bg-gradient-to-r from-primary-container via-secondary to-primary"></div>
{/*  Dialog Header  */}
<div className="p-space-lg bg-surface-container-lowest flex items-start justify-between">
<div className="flex items-start gap-space-sm">
<div className="w-10 h-10 rounded-lg bg-primary-container/15 text-primary flex items-center justify-center shrink-0">
<span className="material-symbols-outlined text-[24px]">draw</span>
</div>
<div className="flex flex-col">
<div className="flex items-center gap-space-xs">
<span className="font-headline-sm text-headline-sm text-on-surface font-semibold">Electronic Signature</span>
<span className="px-2 py-0.5 rounded-full bg-surface-container text-secondary font-label-sm text-[10px] uppercase font-mono tracking-wide">21 CFR Part 11</span>
</div>
<span className="font-caption text-caption text-on-surface-variant">
                {binder ? `${binder.productName} • Lot ${binder.lotNo} • Batch ${binder.batchNo}` : "Select a binder to begin"}
              </span>
</div>
</div>
<div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-secondary-container/40 text-on-secondary-container font-label-sm text-[11px] font-mono">
<span className="material-symbols-outlined text-[14px]">lock</span>
<span>TLS • SHA-256</span>
</div>
</div>
{/*  Dialog Body  */}
<form className="p-space-lg space-y-space-md" onSubmit={handleSign}>
{/*  Signer Information  */}
<div className="p-space-md rounded-lg bg-surface-container-low">
<div className="flex items-center justify-between mb-space-xs">
<span className="font-caption text-caption text-on-surface-variant uppercase tracking-wider font-semibold">Signer Information (§11.50 / §11.200)</span>
<span className="inline-flex items-center gap-1 font-label-sm text-[10px] text-secondary font-mono">
<span className="material-symbols-outlined text-[13px]">verified_user</span> Authenticated Session
              </span>
</div>
<div className="grid grid-cols-1 sm:grid-cols-3 gap-space-sm">
<div className="p-space-sm rounded bg-surface-container-lowest">
<span className="block font-caption text-[10px] text-on-surface-variant uppercase">Full Legal Name</span>
<span className="font-body-md text-body-md font-semibold text-on-surface">{currentUser?.fullName ?? "—"}</span>
</div>
<div className="p-space-sm rounded bg-surface-container-lowest flex items-center justify-between">
<div>
<span className="block font-caption text-[10px] text-on-surface-variant uppercase">User ID</span>
<span className="font-label-sm text-label-sm text-on-surface font-mono">{currentUser?.userId ?? "—"}</span>
</div>
<span className="material-symbols-outlined text-on-surface-variant text-[16px]">lock</span>
</div>
<div className="p-space-sm rounded bg-surface-container-lowest">
<span className="block font-caption text-[10px] text-on-surface-variant uppercase">Active Role</span>
<span className="font-body-sm text-body-sm text-on-surface truncate">{currentUser?.roles?.join(" / ") ?? "—"}</span>
</div>
</div>
</div>
{/*  Sign-off Route Progress  */}
{signState && signState.route.steps.length > 0 && (
<div className="space-y-space-xs">
<div className="flex items-center justify-between">
<span className="font-caption text-caption text-on-surface-variant uppercase tracking-wider font-semibold">Sign-off Route Progress</span>
<span className="font-caption text-[11px] text-on-surface-variant font-mono">
                  {signState.route.steps.filter((s) => s.signed).length}/{signState.route.steps.length} signed
                </span>
</div>
<div className="grid grid-cols-3 gap-space-sm">
{signState.route.steps.map((step) => {
  const meta = MEANINGS.find((m) => m.value === step.meaning);
  const isSelected = meaning === step.meaning;
  const disabled = !currentUser || !can(currentUser, meta?.permission ?? "") || step.signed || Boolean(binder?.locked);
  return (
    <button
      className={`p-space-sm rounded-lg text-left transition-colors ${
        step.signed
          ? "bg-secondary-container text-on-secondary-container"
          : isSelected
            ? "bg-primary-container text-on-primary-container shadow-sm"
            : "bg-surface-container opacity-70 hover:opacity-100"
      } ${disabled && !isSelected ? "cursor-not-allowed" : "cursor-pointer"}`}
      disabled={disabled}
      key={step.meaning}
      onClick={() => setMeaning(step.meaning)}
      type="button"
    >
      <div className="flex items-center justify-between">
        <span className="font-label-sm text-label-sm font-bold uppercase tracking-wider">{meta?.label ?? step.meaning}</span>
        <span className="material-symbols-outlined text-[18px]">
          {step.signed ? "check_circle" : isSelected ? "radio_button_checked" : "radio_button_unchecked"}
        </span>
      </div>
      <p className="font-caption text-[11px] mt-1 leading-snug opacity-90">
        {step.signed && step.signerName ? `Signed by ${step.signerName}` : meta?.description}
      </p>
      {step.signed && step.signedAt && (
        <div className="mt-1 font-label-sm text-[9px] font-mono opacity-80">{fmtDateTimeFull(new Date(step.signedAt))}</div>
      )}
    </button>
  );
})}
</div>
</div>
)}
{/*  Record Summary  */}
{binder && (
<div className="p-space-md rounded-lg bg-surface-container-low space-y-space-xs">
<span className="font-caption text-caption text-on-surface-variant uppercase tracking-wider font-semibold">Record Summary &amp; Associated Payload</span>
<div className="grid grid-cols-1 md:grid-cols-2 gap-space-sm text-on-surface pt-1">
<div className="flex items-start gap-2">
<span className="material-symbols-outlined text-secondary text-[18px] mt-0.5">inventory_2</span>
<div className="flex flex-col">
<span className="font-caption text-[10px] text-on-surface-variant uppercase font-medium">Record ID / Lot Batch</span>
<span className="font-label-md text-label-md text-primary font-mono font-semibold">{binder.id} (Lot {binder.lotNo})</span>
</div>
</div>
<div className="flex items-start gap-2">
<span className="material-symbols-outlined text-secondary text-[18px] mt-0.5">medication</span>
<div className="flex flex-col">
<span className="font-caption text-[10px] text-on-surface-variant uppercase font-medium">Target Bioproduct</span>
<span className="font-body-md text-body-md font-medium">{binder.productName} {binder.strength}</span>
</div>
</div>
<div className="flex items-start gap-2">
<span className="material-symbols-outlined text-secondary text-[18px] mt-0.5">alt_route</span>
<div className="flex flex-col">
<span className="font-caption text-[10px] text-on-surface-variant uppercase font-medium">Current Workflow Stage</span>
<span className="font-body-md text-body-md text-on-surface">{stageName}</span>
</div>
</div>
<div className="flex items-center justify-between md:col-span-2 pt-1 border-t border-outline-variant/30">
<div className="flex items-center gap-1.5">
<span className="material-symbols-outlined text-secondary text-[16px]">timer</span>
<span className="font-caption text-[11px] text-on-surface-variant">Record state:</span>
<span className="font-label-sm text-label-sm text-on-surface font-mono font-semibold">{binder.locked ? "LOCKED" : "ACTIVE"}</span>
</div>
<span className="inline-flex items-center px-2 py-0.5 rounded bg-surface-container-high text-on-surface-variant font-label-sm text-[10px] font-mono">
                  Trays: {binder.trayCount ?? binder.unitBarcodes?.length ?? "—"}
                </span>
</div>
</div>
</div>
)}
{/*  Timestamp  */}
<div className="flex items-center justify-between px-space-md py-2.5 rounded-lg bg-surface-container font-label-md text-label-sm text-on-surface">
<div className="flex items-center gap-space-xs">
<span className="material-symbols-outlined text-secondary text-[18px]">alarm_on</span>
<span className="font-caption text-caption text-on-surface-variant">Will be recorded automatically:</span>
<span className="font-mono text-primary font-bold">{fmtDateTimeFull(now)} UTC</span>
</div>
<span className="px-1.5 py-0.5 rounded bg-surface-container-highest text-on-surface-variant font-label-sm text-[10px] font-mono">
              Server Time
            </span>
</div>
{/*  Consent  */}
<div className="p-space-md rounded-lg bg-surface-container-lowest">
<label className="flex items-start gap-space-sm cursor-pointer select-none">
<input
  checked={consent}
  className="mt-1 w-4 h-4 rounded text-primary focus:ring-primary focus:ring-offset-0 cursor-pointer"
  id="sigConsentCheck"
  onChange={(event) => setConsent(event.target.checked)}
  type="checkbox"
/>
<div className="flex flex-col">
<span className="font-body-md text-body-md font-semibold text-on-surface">
                  I confirm this record is accurate and complete
                </span>
<span className="font-caption text-caption text-on-surface-variant leading-relaxed mt-0.5">
                  Under 21 CFR Part 11 §11.100, this electronic signature is the legally binding equivalent of a handwritten signature, holding identical legal liability and regulatory traceability.
                </span>
</div>
</label>
</div>
{/*  Password  */}
<div className="space-y-space-xs">
<div className="flex items-center justify-between">
<label className="font-body-sm text-body-sm font-medium text-on-surface" htmlFor="sigPasswordInput">
                Account Password Verification
              </label>
<span className="font-caption text-[11px] text-on-surface-variant">Re-entry required per §11.200</span>
</div>
<div className="relative">
<span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-[18px]">key</span>
<input
  autoComplete="current-password"
  className="w-full pl-10 pr-10 py-2 rounded-lg bg-surface-container-lowest text-on-surface text-body-md focus:outline-none focus:ring-2 focus:ring-primary h-11 placeholder:text-outline"
  id="sigPasswordInput"
  onChange={(event) => setPassword(event.target.value)}
  placeholder="Enter password to authenticate"
  type={showPassword ? "text" : "password"}
  value={password}
/>
<button
  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface p-1"
  onClick={() => setShowPassword((v) => !v)}
  type="button"
>
<span className="material-symbols-outlined text-[18px]">{showPassword ? "visibility_off" : "visibility"}</span>
</button>
</div>
{error && <p className="font-caption text-[11px] text-error font-medium" role="alert">{error}</p>}
{success && (
<div className="p-2 rounded bg-secondary-container/40 text-on-secondary-container font-body-sm text-body-sm flex items-center gap-2" role="status">
<span className="material-symbols-outlined text-[18px]">check_circle</span>
<span>{success}</span>
</div>
)}
</div>
{/*  Actions  */}
<div className="flex items-center justify-end gap-space-sm pt-space-sm">
<button
  className="min-h-[44px] px-space-lg rounded-lg bg-surface-container text-on-surface font-body-md font-medium hover:bg-surface-container-high transition-colors"
  onClick={() => {
    setConsent(false);
    setPassword("");
    setError("");
  }}
  type="button"
>
              Clear
            </button>
<button
  className="min-h-[44px] px-space-xl rounded-lg bg-primary text-on-primary font-body-md font-semibold transition-all flex items-center gap-2 shadow-sm disabled:opacity-40 disabled:cursor-not-allowed"
  disabled={!canSubmit}
  type="submit"
>
<span className="material-symbols-outlined text-[18px]">verified</span>
<span>{submitting ? "Signing…" : "Sign"}</span>
</button>
</div>
</form>
</div>
</div>
{/*  RIGHT: Signature Ledger (Variant C — real data)  */}
<div className="xl:col-span-5 flex flex-col gap-space-lg">
<div className="rounded-xl bg-surface-container-lowest shadow-md overflow-hidden">
<div className="p-space-md bg-surface-container-lowest flex items-center justify-between">
<div className="flex items-center gap-space-xs">
<span className="material-symbols-outlined text-secondary text-[20px]">verified</span>
<span className="font-headline-sm text-headline-sm text-on-surface font-semibold">Signature Ledger</span>
</div>
<span className="px-2 py-0.5 rounded bg-surface-container text-on-surface-variant font-label-sm text-[10px] font-mono">
            {signState?.signatures.length ?? 0} signature(s)
          </span>
</div>
<div className="p-space-md space-y-space-md">
{!binder ? (
<p className="font-body-sm text-body-sm text-on-surface-variant">Select a binder to view its signature ledger.</p>
) : (signState?.signatures.length ?? 0) === 0 ? (
<p className="font-body-sm text-body-sm text-on-surface-variant">No electronic signatures recorded for this binder yet.</p>
) : (
<div className="space-y-2">
{signState!.signatures.map((sig: Signature) => (
<div className="flex items-center justify-between p-2 rounded bg-surface-container-low font-body-sm" key={sig.id}>
<div className="flex items-center gap-2 min-w-0">
<span className="material-symbols-outlined text-secondary text-[16px] shrink-0">check_circle</span>
<div className="flex flex-col min-w-0">
<span className="font-mono text-[11px] text-primary truncate">{sig.signerFullName} • {fmtDateTimeFull(new Date(sig.at))} • {sig.meaning}</span>
<span className="font-label-sm text-[10px] text-on-surface-variant font-mono">{sig.signerUserId}</span>
</div>
</div>
<span className="font-label-sm text-[10px] text-on-surface-variant font-mono shrink-0">{sig.id.slice(0, 8)}</span>
</div>
))}
</div>
)}
{/*  Latest stamp preview  */}
{signState && signState.signatures.length > 0 && (() => {
  const last = signState.signatures[signState.signatures.length - 1];
  return (
<div className="p-space-md rounded-lg bg-surface-container-low shadow-sm relative overflow-hidden">
<span className="material-symbols-outlined absolute -right-4 -bottom-4 text-surface-container text-[120px] pointer-events-none select-none">approval_delegation</span>
<div className="relative z-10 flex flex-col gap-space-xs">
<div className="flex items-center gap-2">
<span className="w-2.5 h-2.5 rounded-full bg-secondary"></span>
<span className="font-headline-sm text-body-lg font-bold text-primary tracking-tight">
                  Signed by {last.signerFullName} • {fmtDateTimeFull(new Date(last.at))} • {last.meaning}
                </span>
</div>
<div className="font-mono text-[11px] text-on-surface-variant">
                  Signature ID: {last.id} • Bound to binder {last.binderId}
                </div>
<div className="mt-2 pt-2 border-t border-outline-variant/30 flex items-start gap-1.5">
<span className="material-symbols-outlined text-secondary text-[16px] mt-0.5 shrink-0">gavel</span>
<p className="font-caption text-[10px] text-on-surface-variant leading-tight">
<strong className="text-on-surface">Legally equivalent to a handwritten signature under 21 CFR Part 11.</strong>{" "}
                    Tamper-evident record sealed at timestamp. Any subsequent alteration invalidates this manifest.
                  </p>
</div>
</div>
</div>
  );
})()}
</div>
</div>
{/*  Route detail table  */}
{signState && signState.route.steps.length > 0 && (
<div className="rounded-xl bg-surface-container-lowest shadow-md overflow-hidden">
<div className="p-space-md bg-surface-container-lowest flex items-center justify-between">
<span className="font-headline-sm text-headline-sm text-on-surface font-semibold">Route Detail</span>
<span className={`px-2 py-0.5 rounded font-label-sm text-[10px] font-mono font-bold ${signState.route.complete ? "bg-secondary-container text-on-secondary-container" : "bg-surface-container text-on-surface-variant"}`}>
              {signState.route.complete ? "COMPLETE" : "PENDING"}
            </span>
</div>
<div className="px-space-md pb-space-md">
<table className="w-full text-left font-body-sm text-body-sm">
<thead>
<tr className="text-on-surface-variant font-caption text-caption uppercase">
<th className="py-2">#</th>
<th>Meaning</th>
<th>Required Role</th>
<th>Status</th>
</tr>
</thead>
<tbody className="divide-y divide-surface-container">
{signState.route.steps.map((step) => (
<tr key={step.order}>
<td className="py-2 font-mono text-on-surface-variant">{step.order}</td>
<td className="font-semibold text-on-surface">{step.meaning}</td>
<td className="text-on-surface-variant">{step.role}</td>
<td>
<span className={`inline-flex items-center gap-1 font-label-sm text-[11px] font-mono ${step.signed ? "text-secondary" : "text-outline"}`}>
<span className="material-symbols-outlined text-[14px]">{step.signed ? "check_circle" : "pending"}</span>
                          {step.signed ? step.signerName ?? "Signed" : step.required ? "Required" : "Optional"}
                        </span>
</td>
</tr>
))}
</tbody>
</table>
</div>
</div>
)}
</div>
</div>
{/*  Bottom compliance note  */}
<section className="mt-space-lg p-space-md rounded-xl bg-surface-container-low shadow-sm flex flex-col md:flex-row items-center justify-between gap-space-md">
<div className="flex items-center gap-space-md">
<div className="w-10 h-10 rounded-lg bg-surface-container-highest text-tertiary flex items-center justify-center shrink-0">
<span className="material-symbols-outlined text-[22px]">policy</span>
</div>
<div className="flex flex-col">
<span className="font-headline-sm text-body-md font-semibold text-on-surface">FDA 21 CFR §11.50 Compliance Note</span>
<span className="font-body-sm text-body-sm text-on-surface-variant">
          Signatures manifested on screen, export PDFs, and batch logs carry the printed name of the signer, the date and time, and the explicit associated meaning. Password re-entry is enforced on every signing action.
        </span>
</div>
</div>
<span className="px-2.5 py-1 rounded bg-secondary-container text-on-secondary-container font-label-sm text-[11px] font-mono font-semibold shrink-0">
        Valid
      </span>
</section>
</div>

    </AppLayout>
  );
}
