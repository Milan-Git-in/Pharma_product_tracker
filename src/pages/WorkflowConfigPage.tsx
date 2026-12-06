"use client";

import React, { useState, useEffect, useMemo } from "react";
import AppLayout from "@/components/layout/AppLayout";
import StatusPill from "@/components/ui/StatusPill";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import {
  WorkflowStage,
  HoldRule,
  SignRoute,
  SignRouteStep,
  Role,
  ESignMeaning,
} from "@/domain/types";
import { configClient } from "@/services/config-client";
import { useSession } from "@/services/session";
import { can } from "@/services/permission";
import { useToast } from "@/components/ui/Toast";
import {
  validateWorkflowStages,
  validateHoldRules,
  validateSignRoute,
  minutesToHhMm,
  hhMmToMinutes,
} from "@/domain/workflow";
import { TermsDictionary } from "@/config/terms";

export type WorkflowTab = "stages" | "hold-rules" | "sign-route" | "general";

interface WorkflowConfigPageProps {
  initialTab?: WorkflowTab;
}

export default function WorkflowConfigPage({ initialTab = "stages" }: WorkflowConfigPageProps) {
  const { currentUser, currentRole, terms, term } = useSession();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<WorkflowTab>(initialTab);
  const [loading, setLoading] = useState(false);

  // Data states
  const [stages, setStages] = useState<WorkflowStage[]>([]);
  const [holdRules, setHoldRules] = useState<HoldRule[]>([]);
  const [signRoute, setSignRoute] = useState<SignRoute>({ steps: [] });
  const [storageDetail, setStorageDetail] = useState<string>("cold_room_rack_pallet");
  const [companyProfile, setCompanyProfile] = useState<{
    companyName: string;
    divisionName: string;
    facilityCode: string;
    address: string;
  }>({
    companyName: "",
    divisionName: "",
    facilityCode: "",
    address: "",
  });
  const [termsForm, setTermsForm] = useState<TermsDictionary>({ ...terms });

  // Versions
  const [workflowVersion, setWorkflowVersion] = useState<number>(1);

  // --- HOLD RULE EDIT / ADD MODAL ---
  const [holdModalOpen, setHoldModalOpen] = useState(false);
  const [holdModalMode, setHoldModalMode] = useState<"ADD" | "EDIT">("ADD");
  const [editingHoldId, setEditingHoldId] = useState<string | null>(null);
  const [holdFormData, setHoldFormData] = useState<{
    id: string;
    name: string;
    startTrigger: string;
    stopTrigger: string;
    limitHhMm: string;
    warnAtPercent: number;
    productFilter: string;
    active: boolean;
  }>({
    id: "",
    name: "",
    startTrigger: "",
    stopTrigger: "",
    limitHhMm: "01:00",
    warnAtPercent: 80,
    productFilter: "",
    active: true,
  });

  // --- SIGN ROUTE STEP EDIT / ADD MODAL ---
  const [signStepModalOpen, setSignStepModalOpen] = useState(false);
  const [signStepModalMode, setSignStepModalMode] = useState<"ADD" | "EDIT">("ADD");
  const [editingSignStepOrder, setEditingSignStepOrder] = useState<number | null>(null);
  const [signStepFormData, setSignStepFormData] = useState<SignRouteStep>({
    order: 1,
    meaning: "INITIATOR",
    role: "INITIATOR",
    required: true,
  });

  // --- REASON FOR CHANGE & ACTION CONFIRM MODAL ---
  const [reasonModalOpen, setReasonModalOpen] = useState(false);
  const [reasonActionType, setReasonActionType] = useState<
    "SAVE_STAGES" | "SAVE_HOLD_RULES" | "SAVE_SIGN_ROUTE" | "SAVE_GENERAL" | "IMPORT_CONFIG" | null
  >(null);
  const [reasonText, setReasonText] = useState("");
  const [reasonSubmitting, setReasonSubmitting] = useState(false);
  const [pendingImportPayload, setPendingImportPayload] = useState<any>(null);

  // Permissions: Allow if currentRole is ADMIN or user has admin group / workflow.configure
  const canConfigure = currentRole === "ADMIN" || (currentUser?.groupIds?.includes("group-admin") ?? false) || can(currentUser, "workflow.configure");

  // Load All Configuration
  const loadAllConfig = async () => {
    setLoading(true);
    try {
      const [stagesRes, holdRes, routeRes, generalRes] = await Promise.all([
        configClient.getWorkflowStages(),
        configClient.getHoldRules(),
        configClient.getSignRoute(),
        configClient.getGeneralConfig(),
      ]);

      if (stagesRes.ok && stagesRes.data) {
        setStages(stagesRes.data.stages);
        setWorkflowVersion(stagesRes.data.version);
      }
      if (holdRes.ok && holdRes.data) {
        setHoldRules(holdRes.data);
      }
      if (routeRes.ok && routeRes.data) {
        setSignRoute(routeRes.data);
      }
      if (generalRes.ok && generalRes.data) {
        setStorageDetail(generalRes.data.storageDetail);
        setCompanyProfile(generalRes.data.company);
        setTermsForm(generalRes.data.terms);
      }
    } catch (err: any) {
      console.error("Failed to load workflow configuration:", err);
      showToast("error", "Error", "Failed to retrieve workflow configuration.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAllConfig();
  }, []);

  // Keep termsForm initialized from loadAllConfig or initial terms without stomping user input while typing
  useEffect(() => {
    setTermsForm((prev) => ({ ...terms, ...prev }));
  }, []);

  // Available triggers for hold-time rules (Standard movements + STAGE_ENTER/EXIT for existing stages)
  const availableTriggers = useMemo(() => {
    const list = [
      { id: "RECEIVED", label: "Event: RECEIVED (Batch Intake)" },
      { id: "LOAD", label: "Event: LOAD (Cold Room Load)" },
      { id: "UNLOAD", label: "Event: UNLOAD (Cold Room Unload)" },
      { id: "TRANSFER", label: "Event: TRANSFER (Inter-chamber movement)" },
    ];
    for (const stage of stages) {
      list.push({ id: `STAGE_ENTER:${stage.id}`, label: `Stage Enter: ${stage.name} [${stage.id}]` });
      list.push({ id: `STAGE_EXIT:${stage.id}`, label: `Stage Exit: ${stage.name} [${stage.id}]` });
    }
    return list;
  }, [stages]);

  /** Short human label for a hold-rule trigger, e.g. "Enter · Cold room". */
  const shortTriggerLabel = (id: string): string => {
    const found = availableTriggers.find((t) => t.id === id);
    if (!found) return id;
    return found.label
      .replace(/^Event: /, "")
      .replace(/^Stage Enter: /, "Enter · ")
      .replace(/^Stage Exit: /, "Exit · ")
      .replace(/ \[.*\]$/, "");
  };

  // Stage validation status
  const stageValidation = useMemo(() => validateWorkflowStages(stages), [stages]);
  const holdValidation = useMemo(() => validateHoldRules(holdRules, stages), [holdRules, stages]);
  const signValidation = useMemo(() => validateSignRoute(signRoute), [signRoute]);

  // ==========================================
  // HOLD RULES HANDLERS
  // ==========================================
  const handleOpenAddHoldRule = () => {
    setHoldModalMode("ADD");
    setEditingHoldId(null);
    setHoldFormData({
      id: `rule-${Date.now().toString().slice(-4)}`,
      name: "",
      startTrigger: availableTriggers[0]?.id || "RECEIVED",
      stopTrigger: availableTriggers[1]?.id || "LOAD",
      limitHhMm: "01:00",
      warnAtPercent: 80,
      productFilter: "",
      active: true,
    });
    setHoldModalOpen(true);
  };

  const handleOpenEditHoldRule = (rule: HoldRule) => {
    setHoldModalMode("EDIT");
    setEditingHoldId(rule.id);
    setHoldFormData({
      id: rule.id,
      name: rule.name,
      startTrigger: rule.startTrigger,
      stopTrigger: rule.stopTrigger,
      limitHhMm: minutesToHhMm(rule.limitMinutes),
      warnAtPercent: rule.warnAtPercent,
      productFilter: rule.productFilter || "",
      active: rule.active,
    });
    setHoldModalOpen(true);
  };

  const handleSaveHoldRuleModal = () => {
    if (!holdFormData.name.trim()) {
      showToast("error", "Validation Error", "Rule name cannot be empty.");
      return;
    }
    const limitMinutes = hhMmToMinutes(holdFormData.limitHhMm);
    if (limitMinutes <= 0) {
      showToast("error", "Validation Error", "Hold time limit must be greater than 0 minutes (format HH:MM).");
      return;
    }

    if (holdModalMode === "ADD") {
      const newRule: HoldRule = {
        id: holdFormData.id,
        name: holdFormData.name.trim(),
        startTrigger: holdFormData.startTrigger,
        stopTrigger: holdFormData.stopTrigger,
        limitMinutes,
        warnAtPercent: Number(holdFormData.warnAtPercent) || 80,
        productFilter: holdFormData.productFilter.trim() || undefined,
        active: holdFormData.active,
      };
      setHoldRules([...holdRules, newRule]);
      showToast("info", "Rule Added", `Hold rule "${newRule.name}" added to draft.`);
    } else if (holdModalMode === "EDIT" && editingHoldId) {
      setHoldRules(
        holdRules.map((r) =>
          r.id === editingHoldId
            ? {
                ...r,
                name: holdFormData.name.trim(),
                startTrigger: holdFormData.startTrigger,
                stopTrigger: holdFormData.stopTrigger,
                limitMinutes,
                warnAtPercent: Number(holdFormData.warnAtPercent) || 80,
                productFilter: holdFormData.productFilter.trim() || undefined,
                active: holdFormData.active,
              }
            : r
        )
      );
      showToast("info", "Rule Updated", `Hold rule "${holdFormData.name}" updated in draft.`);
    }
    setHoldModalOpen(false);
  };

  const handleToggleHoldRuleActive = (ruleId: string) => {
    setHoldRules(
      holdRules.map((r) => (r.id === ruleId ? { ...r, active: !r.active } : r))
    );
  };

  const handleRemoveHoldRule = (ruleId: string) => {
    setHoldRules(holdRules.filter((r) => r.id !== ruleId));
    showToast("info", "Rule Removed", "Hold time rule deleted from draft.");
  };

  // ==========================================
  // SIGN ROUTE HANDLERS
  // ==========================================
  const handleOpenAddSignStep = () => {
    setSignStepModalMode("ADD");
    setEditingSignStepOrder(null);
    setSignStepFormData({
      order: (signRoute.steps.length || 0) + 1,
      meaning: "REVIEW",
      role: "HOD",
      required: true,
    });
    setSignStepModalOpen(true);
  };

  const handleOpenEditSignStep = (step: SignRouteStep) => {
    setSignStepModalMode("EDIT");
    setEditingSignStepOrder(step.order);
    setSignStepFormData({ ...step });
    setSignStepModalOpen(true);
  };

  const handleSaveSignStepModal = () => {
    const existing = [...signRoute.steps];
    if (signStepModalMode === "ADD") {
      existing.push(signStepFormData);
    } else if (signStepModalMode === "EDIT" && editingSignStepOrder !== null) {
      const idx = existing.findIndex((s) => s.order === editingSignStepOrder);
      if (idx >= 0) existing[idx] = signStepFormData;
    }
    // sort and reindex
    existing.sort((a, b) => a.order - b.order);
    const reindexed = existing.map((s, idx) => ({ ...s, order: idx + 1 }));
    setSignRoute({ steps: reindexed });
    setSignStepModalOpen(false);
    showToast("info", "Signature Step Saved", "Signature route updated in draft.");
  };

  const handleRemoveSignStep = (order: number) => {
    const updated = signRoute.steps
      .filter((s) => s.order !== order)
      .map((s, idx) => ({ ...s, order: idx + 1 }));
    setSignRoute({ steps: updated });
    showToast("info", "Step Removed", "Signature route step removed.");
  };

  // ==========================================
  // SAVE / SUBMIT WITH REASON MODAL
  // ==========================================
  const triggerSaveAction = (
    type: "SAVE_STAGES" | "SAVE_HOLD_RULES" | "SAVE_SIGN_ROUTE" | "SAVE_GENERAL"
  ) => {
    setReasonActionType(type);
    setReasonText("");
    setReasonModalOpen(true);
  };

  const handleExecuteSave = async () => {
    if (!currentUser || !reasonActionType) return;
    if (!reasonText.trim() || reasonText.trim().length < 5) {
      showToast("error", "Validation Error", "Mandatory Reason for Change (min 5 characters) must be entered.");
      return;
    }

    setReasonSubmitting(true);
    try {
      if (reasonActionType === "SAVE_STAGES") {
        const res = await configClient.updateWorkflowStages(stages, reasonText.trim());
        if (res.ok && res.data) {
          setStages(res.data.stages);
          setWorkflowVersion(res.data.version);
          showToast("success", "Workflow Published", `Stages updated and hash-sealed as v${res.data.version}.`);
          setReasonModalOpen(false);
        } else if (res.error) {
          showToast("error", "Publication Rejected", res.error.message);
        }
      } else if (reasonActionType === "SAVE_HOLD_RULES") {
        const res = await configClient.updateHoldRules(holdRules, reasonText.trim());
        if (res.ok && res.data) {
          setHoldRules(res.data.rules);
          showToast("success", "Hold Rules Published", `Hold-time rules updated (v${res.data.version}).`);
          setReasonModalOpen(false);
        } else if (res.error) {
          showToast("error", "Save Rejected", res.error.message);
        }
      } else if (reasonActionType === "SAVE_SIGN_ROUTE") {
        const res = await configClient.updateSignRoute(signRoute, reasonText.trim());
        if (res.ok && res.data) {
          setSignRoute(res.data.route);
          showToast("success", "Signature Routing Published", `Route updated (v${res.data.version}).`);
          setReasonModalOpen(false);
        } else if (res.error) {
          showToast("error", "Save Rejected", res.error.message);
        }
      } else if (reasonActionType === "SAVE_GENERAL") {
        const generalRes = await configClient.updateGeneralConfig(
          {
            terms: termsForm,
            company: companyProfile,
            storageDetail,
          },
          reasonText.trim()
        );

        if (generalRes.ok && generalRes.data) {
          setTermsForm(generalRes.data.terms);
          setCompanyProfile(generalRes.data.company);
          setStorageDetail(generalRes.data.storageDetail);
          showToast("success", "General Config Saved", "Terminology, company profile, and storage details updated.");
          setReasonModalOpen(false);
        } else {
          showToast("error", "Error", generalRes.error?.message || "Failed to save general configuration settings.");
        }
      } else if (reasonActionType === "IMPORT_CONFIG" && pendingImportPayload) {
        const res = await configClient.importFullConfig(pendingImportPayload, reasonText.trim());
        if (res.ok) {
          showToast("success", "Config Restored", "Configuration imported and restored successfully.");
          setReasonModalOpen(false);
          setPendingImportPayload(null);
          await loadAllConfig();
        } else if (res.error) {
          showToast("error", "Import Failed", res.error.message);
        }
      }
    } catch (err: any) {
      showToast("error", "Operation Failed", err?.message || "An unexpected error occurred.");
    } finally {
      setReasonSubmitting(false);
    }
  };

  // ==========================================
  // EXPORT / IMPORT CONFIG
  // ==========================================
  const handleExportConfig = async () => {
    try {
      const res = await configClient.exportFullConfig();
      if (res.ok && res.data) {
        const jsonStr = JSON.stringify(res.data, null, 2);
        const blob = new Blob([jsonStr], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `PTS_Config_Export_${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast("success", "Configuration Exported", "Complete JSON configuration package downloaded.");
      } else {
        showToast("error", "Export Failed", res.error?.message || "Failed to export config.");
      }
    } catch (err: any) {
      showToast("error", "Export Error", err?.message || "Failed to download export.");
    }
  };

  const handleImportFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const content = event.target?.result as string;
        const parsed = JSON.parse(content);
        if (!parsed || !parsed.configuration) {
          showToast("error", "Invalid File", "Uploaded file does not match PTS configuration format.");
          return;
        }
        setPendingImportPayload(parsed);
        setReasonActionType("IMPORT_CONFIG");
        setReasonText("");
        setReasonModalOpen(true);
      } catch (err) {
        showToast("error", "Parsing Error", "Invalid JSON file syntax.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  return (
    <AppLayout>
      <div className="flex flex-col w-full pb-16 text-left">
        {/* Top Command & Compliance Header */}
        <section className="p-space-lg bg-surface-container-lowest shadow-xs rounded-xl mb-space-md border border-outline-variant/40 flex flex-col gap-space-md">
          <div className="flex flex-wrap items-center justify-between gap-space-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-secondary-container/40 text-on-secondary-container font-mono text-[11px] font-semibold tracking-wider">
                <span className="w-1.5 h-1.5 rounded-full bg-secondary animate-pulse" />
                21 CFR PART 11 VALIDATED PROCESS
              </span>
              <span className="text-outline text-xs">•</span>
              <span className="inline-flex items-center px-2 py-0.5 rounded bg-surface-container-high text-on-surface-variant font-mono text-xs">
                SOP-WFL-002 REV 03
              </span>
              <span className="text-outline text-xs">•</span>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-primary/10 text-primary font-mono text-xs font-semibold">
                <span className="material-symbols-outlined text-[14px]">schema</span>
                CONFIG VERSION: v{workflowVersion}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-mono text-xs font-semibold inline-flex items-center gap-1">
                <span className="material-symbols-outlined text-[14px] text-emerald-700">verified</span>
                STATE: VALIDATED
              </span>
            </div>
          </div>

          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-space-md">
            <div className="flex flex-col max-w-3xl">
              <h1 className="font-headline-lg text-2xl text-primary font-bold tracking-tight">
                Workflow &amp; Rules Configuration
              </h1>
              <p className="font-body-md text-xs text-on-surface-variant mt-1 leading-relaxed">
                Configure validated stage sequences, allowed transitions, hold-time parameters, and multi-tier cryptographic sign-off rules under strict GMP change control.
              </p>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleExportConfig}
                className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface font-headline-sm text-xs font-semibold transition-colors flex items-center gap-2 border border-outline-variant/40"
                type="button"
              >
                <span className="material-symbols-outlined text-[18px] text-secondary">download</span>
                <span>Export JSON</span>
              </button>

              <label className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface font-headline-sm text-xs font-semibold transition-colors flex items-center gap-2 border border-outline-variant/40 cursor-pointer">
                <span className="material-symbols-outlined text-[18px] text-secondary">upload</span>
                <span>Import JSON</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={handleImportFileSelected}
                />
              </label>

              {activeTab === "stages" && (
                <button
                  onClick={() => triggerSaveAction("SAVE_STAGES")}
                  disabled={!canConfigure || !stageValidation.valid}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-primary hover:bg-primary-container text-on-primary font-headline-sm text-xs font-semibold transition-colors flex items-center gap-2 shadow-xs disabled:opacity-40"
                  type="button"
                >
                  <span className="material-symbols-outlined text-[18px]">verified_user</span>
                  <span>Publish Stages &amp; Seal</span>
                </button>
              )}

              {activeTab === "hold-rules" && (
                <button
                  onClick={() => triggerSaveAction("SAVE_HOLD_RULES")}
                  disabled={!canConfigure || !holdValidation.valid}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-primary hover:bg-primary-container text-on-primary font-headline-sm text-xs font-semibold transition-colors flex items-center gap-2 shadow-xs disabled:opacity-40"
                  type="button"
                >
                  <span className="material-symbols-outlined text-[18px]">save</span>
                  <span>Save Hold Rules</span>
                </button>
              )}

              {activeTab === "sign-route" && (
                <button
                  onClick={() => triggerSaveAction("SAVE_SIGN_ROUTE")}
                  disabled={!canConfigure || !signValidation.valid}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-primary hover:bg-primary-container text-on-primary font-headline-sm text-xs font-semibold transition-colors flex items-center gap-2 shadow-xs disabled:opacity-40"
                  type="button"
                >
                  <span className="material-symbols-outlined text-[18px]">draw</span>
                  <span>Save Sign Route</span>
                </button>
              )}

              {activeTab === "general" && (
                <button
                  onClick={() => triggerSaveAction("SAVE_GENERAL")}
                  disabled={!canConfigure}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-primary hover:bg-primary-container text-on-primary font-headline-sm text-xs font-semibold transition-colors flex items-center gap-2 shadow-xs disabled:opacity-40"
                  type="button"
                >
                  <span className="material-symbols-outlined text-[18px]">tune</span>
                  <span>Save General Config</span>
                </button>
              )}
            </div>
          </div>

          {/* Navigation Tabs Bar */}
          <nav className="flex items-center gap-6 border-t border-outline-variant/30 pt-3 overflow-x-auto select-none">
            <button
              onClick={() => setActiveTab("stages")}
              className={`min-h-[38px] flex items-center gap-2 px-1 font-body-md text-xs font-semibold relative transition-colors ${
                activeTab === "stages"
                  ? "text-primary border-b-2 border-primary pb-2 -mb-px"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">linear_scale</span>
              <span>Workflow Stages</span>
              <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary font-mono text-[10px] font-bold">
                {stages.length} Stages
              </span>
            </button>

            <button
              onClick={() => setActiveTab("hold-rules")}
              className={`min-h-[38px] flex items-center gap-2 px-1 font-body-md text-xs font-semibold relative transition-colors ${
                activeTab === "hold-rules"
                  ? "text-primary border-b-2 border-primary pb-2 -mb-px"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">timelapse</span>
              <span>Hold-time rules</span>
              <span className="px-2 py-0.5 rounded-full bg-secondary/10 text-secondary font-mono text-[10px] font-bold">
                {holdRules.filter((r) => r.active).length} Active
              </span>
            </button>

            <button
              onClick={() => setActiveTab("sign-route")}
              className={`min-h-[38px] flex items-center gap-2 px-1 font-body-md text-xs font-semibold relative transition-colors ${
                activeTab === "sign-route"
                  ? "text-primary border-b-2 border-primary pb-2 -mb-px"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">draw</span>
              <span>Signature routing</span>
              <span className="px-1.5 py-0.2 rounded bg-surface-container-high text-on-surface-variant font-mono text-[10px]">
                {signRoute.steps.length} Steps
              </span>
            </button>

            <button
              onClick={() => setActiveTab("general")}
              className={`min-h-[38px] flex items-center gap-2 px-1 font-body-md text-xs font-semibold relative transition-colors ${
                activeTab === "general"
                  ? "text-primary border-b-2 border-primary pb-2 -mb-px"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">tune</span>
              <span>General Settings</span>
              <span className="px-1.5 py-0.2 rounded bg-surface-container-high text-on-surface-variant font-mono text-[10px]">
                Terms &amp; Facility
              </span>
            </button>
          </nav>
        </section>

        {/* ======================================================== */}
        {/* TAB 1: WORKFLOW STAGES */}
        {/* ======================================================== */}
        {activeTab === "stages" && (
          <div className="flex flex-col gap-space-md">
            {/* Validation Banner if invalid */}
            {!stageValidation.valid && (
              <div className="p-3 bg-red-50 border border-red-300 rounded-xl text-red-900 text-xs flex items-start gap-2.5">
                <span className="material-symbols-outlined text-red-600 text-[20px] shrink-0">error</span>
                <div className="flex flex-col gap-1">
                  <span className="font-bold">Workflow Validation Blocked:</span>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {stageValidation.errors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {/* Stage editing moved to the visual Workflow Designer */}
            <div className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-6 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <span className="material-symbols-outlined text-[28px] text-primary">hub</span>
                  <div>
                    <h3 className="font-headline-sm text-sm font-bold text-on-surface">
                      Stages are edited in the Workflow Designer
                    </h3>
                    <p className="mt-1 max-w-xl text-xs text-on-surface-variant">
                      The node-graph editor shows the live flow, tray occupancy per stage, and lets you
                      connect movements visually. {stages.length} stages · version {workflowVersion}.
                    </p>
                  </div>
                </div>
                <a
                  href="/admin/workflow/designer"
                  className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary"
                >
                  <span className="material-symbols-outlined text-[18px]">open_in_new</span>
                  Open Workflow Designer
                </a>
              </div>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB 2: HOLD-TIME RULES */}
        {/* ======================================================== */}
        {activeTab === "hold-rules" && (
          <div className="flex flex-col gap-space-md">
            {!holdValidation.valid && (
              <div className="p-3 bg-red-50 border border-red-300 rounded-xl text-red-900 text-xs flex items-start gap-2.5">
                <span className="material-symbols-outlined text-red-600 text-[20px] shrink-0">error</span>
                <div className="flex flex-col gap-1">
                  <span className="font-bold">Hold Rule Validation Errors:</span>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {holdValidation.errors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            <div className="bg-surface-container-lowest rounded-xl p-space-md shadow-xs border border-outline-variant/40 flex flex-wrap items-center justify-between gap-space-md">
              <div className="flex flex-col">
                <div className="flex items-center gap-2">
                  <span className="font-headline-sm text-sm font-bold text-on-surface">
                    Biological Product Hold-Time Rules &amp; Strict Triggers
                  </span>
                  <span className="px-2 py-0.2 rounded bg-secondary-container text-on-secondary-container font-mono text-[10px] font-bold">
                    SPEC §6 Compliant
                  </span>
                </div>
                <p className="font-body-sm text-xs text-on-surface-variant mt-0.5">
                  Limit entered as HH:MM and stored in minutes. Clocks start on Start Trigger and stop on Stop Trigger.
                </p>
              </div>
              <Button
                variant="primary"
                size="sm"
                icon="add"
                onClick={handleOpenAddHoldRule}
                disabled={!canConfigure}
              >
                + Add Hold Rule
              </Button>
            </div>

            {/* Hold Rules — visual clock cards */}
            {holdRules.length === 0 ? (
              <div className="rounded-xl border border-dashed border-outline-variant/60 bg-surface-container-lowest p-8 text-center text-sm text-on-surface-variant">
                No hold-time rules configured. Add one to start measuring time between workflow events.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                {holdRules.map((rule) => {
                  const limitHhMm = minutesToHhMm(rule.limitMinutes);
                  const barPct = Math.min(100, (rule.limitMinutes / Math.max(...holdRules.map((r) => r.limitMinutes), 1)) * 100);
                  const warnPct = (rule.warnAtPercent / 100) * barPct;
                  return (
                    <div
                      key={rule.id}
                      className={`rounded-xl border bg-surface-container-lowest p-4 shadow-xs transition-opacity ${
                        rule.active ? "border-outline-variant/50" : "border-outline-variant/30 opacity-60"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-bold text-on-surface">{rule.name}</p>
                          <p className="font-mono text-[10px] text-outline">{rule.id}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            onClick={() => handleToggleHoldRuleActive(rule.id)}
                            disabled={!canConfigure}
                            className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                              rule.active ? "bg-emerald-100 text-emerald-800" : "bg-surface-container text-outline"
                            }`}
                          >
                            {rule.active ? "ACTIVE" : "INACTIVE"}
                          </button>
                          <button
                            onClick={() => handleOpenEditHoldRule(rule)}
                            disabled={!canConfigure}
                            className="flex h-8 w-8 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container"
                            title="Edit Rule Parameters"
                          >
                            <span className="material-symbols-outlined text-[16px]">edit</span>
                          </button>
                          <button
                            onClick={() => handleRemoveHoldRule(rule.id)}
                            disabled={!canConfigure}
                            className="flex h-8 w-8 items-center justify-center rounded text-red-600 hover:bg-red-50"
                            title="Delete Rule"
                          >
                            <span className="material-symbols-outlined text-[16px]">delete</span>
                          </button>
                        </div>
                      </div>

                      <div className="mt-3 flex items-center gap-2">
                        <span className="rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-primary">
                          {shortTriggerLabel(rule.startTrigger)}
                        </span>
                        <span className="material-symbols-outlined shrink-0 text-[18px] text-outline">arrow_forward</span>
                        <span className="rounded-lg border border-secondary/30 bg-secondary/5 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-secondary">
                          {shortTriggerLabel(rule.stopTrigger)}
                        </span>
                      </div>

                      <div className="mt-3">
                        <div className="flex items-baseline justify-between font-mono text-[10px] text-on-surface-variant">
                          <span className="font-bold text-on-surface">{limitHhMm}</span>
                          <span>warns at {rule.warnAtPercent}%</span>
                          <span>{rule.limitMinutes.toLocaleString()} min</span>
                        </div>
                        <div className="relative mt-1.5 h-2 overflow-visible rounded-full bg-surface-container">
                          <div
                            className="absolute inset-y-0 left-0 rounded-full bg-primary/60"
                            style={{ width: `${barPct}%` }}
                          />
                          <div
                            className="absolute -top-1 h-4 w-0.5 rounded bg-amber-500"
                            style={{ left: `${warnPct}%` }}
                            title={`Warning at ${rule.warnAtPercent}% of limit`}
                          />
                        </div>
                        <p className="mt-1.5 text-[11px] text-on-surface-variant">
                          {rule.productFilter ? (
                            <>Product filter: <span className="font-mono font-semibold text-on-surface">{rule.productFilter}</span></>
                          ) : (
                            "Applies to all products"
                          )}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB 3: SIGNATURE ROUTING */}
        {/* ======================================================== */}
        {activeTab === "sign-route" && (
          <div className="flex flex-col gap-space-md">
            {!signValidation.valid && (
              <div className="p-3 bg-red-50 border border-red-300 rounded-xl text-red-900 text-xs flex items-start gap-2.5">
                <span className="material-symbols-outlined text-red-600 text-[20px] shrink-0">error</span>
                <div className="flex flex-col gap-1">
                  <span className="font-bold">Signature Route Errors:</span>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {signValidation.errors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            <div className="bg-surface-container-lowest rounded-xl p-space-md shadow-xs border border-outline-variant/40 flex flex-wrap items-center justify-between gap-space-md">
              <div className="flex flex-col">
                <div className="flex items-center gap-2">
                  <span className="font-headline-sm text-sm font-bold text-on-surface">
                    21 CFR Part 11 Electronic Signature Sequential Routing
                  </span>
                  <span className="px-2 py-0.2 rounded bg-primary/10 text-primary font-mono text-[10px] font-bold">
                    Chain-of-Custody Sign-Off
                  </span>
                </div>
                <p className="font-body-sm text-xs text-on-surface-variant mt-0.5">
                  Sign-off manifests unlock sequentially once the batch binder transitions into an END stage.
                </p>
              </div>
              <Button
                variant="primary"
                size="sm"
                icon="add"
                onClick={handleOpenAddSignStep}
                disabled={!canConfigure}
              >
                + Add Step
              </Button>
            </div>

            {signRoute.steps.length === 0 ? (
              <div className="rounded-xl border border-dashed border-outline-variant/60 bg-surface-container-lowest p-8 text-center text-sm text-on-surface-variant">
                No signature steps configured. Add a step to define the sign-off chain.
              </div>
            ) : (
              <div className="flex flex-col gap-2 rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-4 shadow-xs">
                <div className="flex flex-wrap items-stretch gap-y-3">
                  {signRoute.steps.map((step, index) => (
                    <React.Fragment key={step.order}>
                      {index > 0 && (
                        <div className="flex items-center px-1" aria-hidden>
                          <span className="material-symbols-outlined text-[20px] text-outline">arrow_forward</span>
                        </div>
                      )}
                      <div className="min-w-[190px] flex-1 rounded-xl border border-outline-variant/50 bg-surface px-3 py-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="rounded-md bg-primary px-2 py-0.5 font-mono text-[10px] font-bold text-on-primary">
                            STEP {step.order}
                          </span>
                          <div className="flex items-center gap-0.5">
                            <button
                              onClick={() => handleOpenEditSignStep(step)}
                              disabled={!canConfigure}
                              className="flex h-7 w-7 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container"
                              title="Edit step"
                            >
                              <span className="material-symbols-outlined text-[15px]">edit</span>
                            </button>
                            <button
                              onClick={() => handleRemoveSignStep(step.order)}
                              disabled={!canConfigure || signRoute.steps.length <= 1}
                              className="flex h-7 w-7 items-center justify-center rounded text-red-600 hover:bg-red-50 disabled:opacity-20"
                              title="Remove step"
                            >
                              <span className="material-symbols-outlined text-[15px]">delete</span>
                            </button>
                          </div>
                        </div>
                        <p className="mt-2 font-mono text-sm font-bold text-primary">{step.meaning}</p>
                        <div className="mt-1.5 flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-secondary">{step.role}</span>
                          <span
                            className={`rounded-full px-2 py-0.5 font-mono text-[9px] font-bold ${
                              step.required ? "bg-emerald-100 text-emerald-800" : "bg-surface-container text-outline"
                            }`}
                          >
                            {step.required ? "REQUIRED" : "OPTIONAL"}
                          </span>
                        </div>
                      </div>
                    </React.Fragment>
                  ))}
                </div>
                <p className="px-1 text-[11px] text-on-surface-variant">
                  Steps unlock sequentially once the batch reaches an END stage. Each signature requires the assigned role and password re-entry.
                </p>
              </div>
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB 4: GENERAL SETTINGS */}
        {/* ======================================================== */}
        {activeTab === "general" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-space-md">
            {/* Terminology Customization */}
            <div className="bg-surface-container-lowest rounded-xl p-space-md shadow-xs border border-outline-variant/40 flex flex-col gap-3">
              <div className="flex items-center justify-between pb-2 border-b border-outline-variant/30">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-primary text-[20px]">translate</span>
                  <h3 className="font-headline-sm text-sm font-bold text-on-surface">
                    Config-First Terminology Dictionary (§4)
                  </h3>
                </div>
                <span className="font-mono text-[10px] text-outline">Updates every page dynamically</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="font-caption text-[11px] font-bold text-on-surface uppercase">
                    Singular Binder Term
                  </label>
                  <input
                    type="text"
                    className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg font-mono text-xs"
                    value={termsForm.binder}
                    onChange={(e) => setTermsForm({ ...termsForm, binder: e.target.value })}
                  />
                </div>
                <div>
                  <label className="font-caption text-[11px] font-bold text-on-surface uppercase">
                    Plural Binders Term
                  </label>
                  <input
                    type="text"
                    className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg font-mono text-xs"
                    value={termsForm.binders}
                    onChange={(e) => setTermsForm({ ...termsForm, binders: e.target.value })}
                  />
                </div>
                <div>
                  <label className="font-caption text-[11px] font-bold text-on-surface uppercase">
                    Cold Room Term
                  </label>
                  <input
                    type="text"
                    className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg font-mono text-xs"
                    value={termsForm.coldRoom}
                    onChange={(e) => setTermsForm({ ...termsForm, coldRoom: e.target.value })}
                  />
                </div>
                <div>
                  <label className="font-caption text-[11px] font-bold text-on-surface uppercase">
                    Rack Term
                  </label>
                  <input
                    type="text"
                    className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg font-mono text-xs"
                    value={termsForm.rack}
                    onChange={(e) => setTermsForm({ ...termsForm, rack: e.target.value })}
                  />
                </div>
                <div>
                  <label className="font-caption text-[11px] font-bold text-on-surface uppercase">
                    Pallet Term
                  </label>
                  <input
                    type="text"
                    className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg font-mono text-xs"
                    value={termsForm.pallet}
                    onChange={(e) => setTermsForm({ ...termsForm, pallet: e.target.value })}
                  />
                </div>
                <div>
                  <label className="font-caption text-[11px] font-bold text-on-surface uppercase">
                    Hold Time Term
                  </label>
                  <input
                    type="text"
                    className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg font-mono text-xs"
                    value={termsForm.holdTime}
                    onChange={(e) => setTermsForm({ ...termsForm, holdTime: e.target.value })}
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-outline-variant/30 flex justify-end">
                <Button
                  variant="primary"
                  size="sm"
                  icon="check"
                  onClick={() => triggerSaveAction("SAVE_GENERAL")}
                  disabled={!canConfigure}
                >
                  Save &amp; Apply Terms
                </Button>
              </div>
            </div>

            {/* Storage Detail & Company Profile */}
            <div className="flex flex-col gap-space-md">
              {/* Storage Detail Level */}
              <div className="bg-surface-container-lowest rounded-xl p-space-md shadow-xs border border-outline-variant/40 flex flex-col gap-3">
                <div className="flex items-center gap-2 pb-2 border-b border-outline-variant/30">
                  <span className="material-symbols-outlined text-secondary text-[20px]">warehouse</span>
                  <h3 className="font-headline-sm text-sm font-bold text-on-surface">
                    Storage Detail Resolution Level
                  </h3>
                </div>
                <div className="space-y-2 text-xs">
                  {[
                    { val: "cold_room_only", label: "Cold Room Only (Chamber level)" },
                    { val: "cold_room_rack", label: "Cold Room + Rack" },
                    { val: "cold_room_rack_pallet", label: "Cold Room + Rack + Pallet (Recommended Cleanroom Granularity)" },
                  ].map((opt) => (
                    <label key={opt.val} className="flex items-center gap-2 cursor-pointer font-body-sm">
                      <input
                        type="radio"
                        name="storageDetail"
                        value={opt.val}
                        checked={storageDetail === opt.val}
                        onChange={(e) => setStorageDetail(e.target.value)}
                        className="text-primary focus:ring-primary"
                      />
                      <span className="text-on-surface">{opt.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Company Profile */}
              <div className="bg-surface-container-lowest rounded-xl p-space-md shadow-xs border border-outline-variant/40 flex flex-col gap-3">
                <div className="flex items-center gap-2 pb-2 border-b border-outline-variant/30">
                  <span className="material-symbols-outlined text-primary text-[20px]">domain</span>
                  <h3 className="font-headline-sm text-sm font-bold text-on-surface">
                    Company &amp; Facility Profile
                  </h3>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="font-caption text-[11px] font-bold text-on-surface uppercase">
                      Company Legal Name
                    </label>
                    <input
                      type="text"
                      className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg text-xs"
                      value={companyProfile.companyName}
                      onChange={(e) =>
                        setCompanyProfile({ ...companyProfile, companyName: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <label className="font-caption text-[11px] font-bold text-on-surface uppercase">
                      Division Name
                    </label>
                    <input
                      type="text"
                      className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg text-xs"
                      value={companyProfile.divisionName}
                      onChange={(e) =>
                        setCompanyProfile({ ...companyProfile, divisionName: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <label className="font-caption text-[11px] font-bold text-on-surface uppercase">
                      Facility Code
                    </label>
                    <input
                      type="text"
                      className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg text-xs font-mono"
                      value={companyProfile.facilityCode}
                      onChange={(e) =>
                        setCompanyProfile({ ...companyProfile, facilityCode: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <label className="font-caption text-[11px] font-bold text-on-surface uppercase">
                      Facility Physical Address
                    </label>
                    <input
                      type="text"
                      className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg text-xs"
                      value={companyProfile.address}
                      onChange={(e) =>
                        setCompanyProfile({ ...companyProfile, address: e.target.value })
                      }
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* MODAL: ADD / EDIT HOLD RULE */}
        {/* ======================================================== */}
        <Modal
          isOpen={holdModalOpen}
          onClose={() => setHoldModalOpen(false)}
          title={holdModalMode === "ADD" ? "Add Hold-Time Rule" : "Edit Hold-Time Rule"}
          badge={holdFormData.id}
          maxWidth="md"
          footer={
            <>
              <Button variant="secondary" size="sm" onClick={() => setHoldModalOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" onClick={handleSaveHoldRuleModal}>
                Apply to Draft
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3 text-xs text-left">
            <div>
              <label className="font-bold uppercase text-[11px]">Rule Name *</label>
              <input
                type="text"
                className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg text-xs"
                value={holdFormData.name}
                onChange={(e) => setHoldFormData({ ...holdFormData, name: e.target.value })}
                placeholder="e.g. Visual inspection maximum hold"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-bold uppercase text-[11px]">Start Trigger *</label>
                <select
                  className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg text-xs font-mono"
                  value={holdFormData.startTrigger}
                  onChange={(e) => setHoldFormData({ ...holdFormData, startTrigger: e.target.value })}
                >
                  {availableTriggers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-bold uppercase text-[11px]">Stop Trigger *</label>
                <select
                  className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg text-xs font-mono"
                  value={holdFormData.stopTrigger}
                  onChange={(e) => setHoldFormData({ ...holdFormData, stopTrigger: e.target.value })}
                >
                  {availableTriggers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-bold uppercase text-[11px]">Hold Limit (HH:MM) *</label>
                <input
                  type="text"
                  placeholder="01:00"
                  className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg font-mono text-xs"
                  value={holdFormData.limitHhMm}
                  onChange={(e) => setHoldFormData({ ...holdFormData, limitHhMm: e.target.value })}
                />
                <span className="text-[10px] text-outline font-mono">
                  Stored as {hhMmToMinutes(holdFormData.limitHhMm)} minutes
                </span>
              </div>

              <div>
                <label className="font-bold uppercase text-[11px]">Warning Threshold % *</label>
                <input
                  type="number"
                  min="1"
                  max="99"
                  className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg font-mono text-xs"
                  value={holdFormData.warnAtPercent}
                  onChange={(e) =>
                    setHoldFormData({ ...holdFormData, warnAtPercent: parseInt(e.target.value, 10) })
                  }
                />
              </div>
            </div>

            <div>
              <label className="font-bold uppercase text-[11px]">Product Filter (Optional)</label>
              <input
                type="text"
                placeholder="Leave empty for all products"
                className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg text-xs font-mono"
                value={holdFormData.productFilter}
                onChange={(e) => setHoldFormData({ ...holdFormData, productFilter: e.target.value })}
              />
            </div>

            <div className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="ruleActive"
                checked={holdFormData.active}
                onChange={(e) => setHoldFormData({ ...holdFormData, active: e.target.checked })}
              />
              <label htmlFor="ruleActive" className="font-bold cursor-pointer">
                Rule Active (Enforce real-time timers and telemetry alarms)
              </label>
            </div>
          </div>
        </Modal>

        {/* ======================================================== */}
        {/* MODAL: ADD / EDIT SIGNATURE ROUTE STEP */}
        {/* ======================================================== */}
        <Modal
          isOpen={signStepModalOpen}
          onClose={() => setSignStepModalOpen(false)}
          title={signStepModalMode === "ADD" ? "Add Signature Step" : "Edit Signature Step"}
          badge={`TIER ${signStepFormData.order}`}
          maxWidth="sm"
          footer={
            <>
              <Button variant="secondary" size="sm" onClick={() => setSignStepModalOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" onClick={handleSaveSignStepModal}>
                Apply Step
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3 text-xs text-left">
            <div>
              <label className="font-bold uppercase text-[11px]">Step Order *</label>
              <input
                type="number"
                min="1"
                className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg font-mono text-xs"
                value={signStepFormData.order}
                onChange={(e) =>
                  setSignStepFormData({ ...signStepFormData, order: parseInt(e.target.value, 10) })
                }
              />
            </div>

            <div>
              <label className="font-bold uppercase text-[11px]">Signature Meaning *</label>
              <select
                className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg text-xs font-mono"
                value={signStepFormData.meaning}
                onChange={(e) =>
                  setSignStepFormData({
                    ...signStepFormData,
                    meaning: e.target.value as ESignMeaning,
                  })
                }
              >
                <option value="INITIATOR">INITIATOR (Record Author / Packaging Floor)</option>
                <option value="REVIEW">REVIEW (Department Review / HOD)</option>
                <option value="APPROVAL">APPROVAL (Quality Assurance / Release)</option>
              </select>
            </div>

            <div>
              <label className="font-bold uppercase text-[11px]">Required Operating Role *</label>
              <select
                className="w-full mt-1 p-2 bg-surface-container-low border border-outline-variant/60 rounded-lg text-xs font-mono"
                value={signStepFormData.role}
                onChange={(e) =>
                  setSignStepFormData({ ...signStepFormData, role: e.target.value as Role })
                }
              >
                <option value="INITIATOR">INITIATOR</option>
                <option value="HOD">HOD</option>
                <option value="QA">QA</option>
                <option value="ADMIN">ADMIN</option>
              </select>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="stepRequired"
                checked={signStepFormData.required}
                onChange={(e) =>
                  setSignStepFormData({ ...signStepFormData, required: e.target.checked })
                }
              />
              <label htmlFor="stepRequired" className="font-bold cursor-pointer">
                Mandatory Step for Final Dossier Release
              </label>
            </div>
          </div>
        </Modal>

        {/* ======================================================== */}
        {/* MODAL: MANDATORY REASON FOR CHANGE & HASH-SEALING */}
        {/* ======================================================== */}
        <Modal
          isOpen={reasonModalOpen}
          onClose={() => setReasonModalOpen(false)}
          title="Regulatory Change Control: Mandatory Reason"
          badge="21 CFR §11.10"
          maxWidth="sm"
          footer={
            <>
              <Button variant="secondary" size="sm" onClick={() => setReasonModalOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={handleExecuteSave}
                loading={reasonSubmitting}
              >
                Commit &amp; Seal
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3 text-xs text-left">
            <p className="text-on-surface leading-relaxed">
              Modifying validated workflow parameters, hold-time rules, or configuration settings generates a new configuration version and appends an immutable entry to the SHA-256 audit ledger.
            </p>

            <div className="flex flex-col gap-1 mt-1">
              <label className="font-caption text-[11px] uppercase font-bold text-on-surface">
                Reason for Change (Min 5 characters) <span className="text-red-700">*</span>
              </label>
              <textarea
                required
                rows={3}
                className="w-full bg-surface-container-low border border-outline-variant/60 rounded-lg p-2.5 text-xs text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
                placeholder="State regulatory justification (e.g. SOP-WFL-002 annual review and hold-time adjustment)..."
                value={reasonText}
                onChange={(e) => setReasonText(e.target.value)}
              />
            </div>
          </div>
        </Modal>
      </div>
    </AppLayout>
  );
}
