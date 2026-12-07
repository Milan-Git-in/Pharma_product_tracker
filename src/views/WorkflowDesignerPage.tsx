"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import dagre from "@dagrejs/dagre";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import AppLayout from "@/components/layout/AppLayout";
import { useToast } from "@/components/ui/Toast";
import { configClient } from "@/services/config-client";
import { useSession } from "@/services/session";
import { can } from "@/services/permission";
import { validateWorkflowStages } from "@/domain/workflow";
import type { Role, StageKind, WorkflowStage } from "@/domain/types";

const NODE_WIDTH = 216;
const NODE_HEIGHT = 104;

const KIND_META: Record<StageKind, { label: string; chip: string }> = {
  START: { label: "Start", chip: "bg-emerald-100 text-emerald-800" },
  PROCESS: { label: "Process", chip: "bg-sky-100 text-sky-800" },
  STORAGE: { label: "Storage", chip: "bg-amber-100 text-amber-800" },
  END: { label: "End", chip: "bg-violet-100 text-violet-800" },
  CORRIDOR: { label: "Transit", chip: "bg-teal-100 text-teal-800" },
};

const ALL_ROLES: Role[] = ["INITIATOR", "HOD", "QA", "ADMIN"];

type StageNodeData = {
  stage: WorkflowStage;
  occupancy: number;
  selected: boolean;
  editing: boolean;
};

function StageNode({ data }: NodeProps<Node<StageNodeData>>) {
  const { stage, occupancy, selected, editing } = data;
  const meta = KIND_META[stage.kind] ?? KIND_META.PROCESS;
  return (
    <div
      className={`w-[216px] rounded-xl border bg-surface-container-lowest px-3 py-2.5 shadow-sm transition-shadow ${
        selected ? "border-primary ring-2 ring-primary/30" : "border-outline-variant"
      } ${editing ? "cursor-pointer" : ""}`}
    >
      <Handle type="target" position={Position.Left} className="!bg-primary" />
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-semibold leading-tight text-on-surface">{stage.name || "Unnamed stage"}</p>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${meta.chip}`}>
          {meta.label}
        </span>
      </div>
      <p className="mt-1 font-mono text-[10px] text-on-surface-variant">{stage.id}</p>
      <div className="mt-2 flex items-center justify-between text-[11px] text-on-surface-variant">
        <span>
          {occupancy > 0 ? `${occupancy} tray${occupancy === 1 ? "" : "s"} inside` : "Empty"}
        </span>
        <span>{stage.allowedRoles.length} role{stage.allowedRoles.length === 1 ? "" : "s"}</span>
      </div>
      {stage.remarksRequired && (
        <p className="mt-1 text-[10px] font-medium text-tertiary">Remarks required on move</p>
      )}
      {stage.kind === "CORRIDOR" && (
        <p className="mt-1 text-[10px] font-medium text-teal-700">⇄ Connects to every phase</p>
      )}
      <Handle type="source" position={Position.Right} className="!bg-primary" />
    </div>
  );
}

const nodeTypes = { stage: StageNode };

function layoutGraph(nodes: Node<StageNodeData>[], edges: Edge[]) {
  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph({ rankdir: "LR", nodesep: 48, ranksep: 110, marginx: 24, marginy: 24 });
  nodes.forEach((node) => graph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT }));
  edges.forEach((edge) => graph.setEdge(edge.source, edge.target));
  dagre.layout(graph);
  return nodes.map((node) => {
    const pos = graph.node(node.id);
    return {
      ...node,
      position: { x: pos.x - NODE_WIDTH / 2, y: pos.y - NODE_HEIGHT / 2 },
    };
  });
}

export default function WorkflowDesignerPage() {
  const { currentUser } = useSession();
  const canConfigure = !!currentUser && can(currentUser, "workflow.configure");

  const [stages, setStages] = useState<WorkflowStage[]>([]);
  const [occupancy, setOccupancy] = useState<Record<string, number>>({});
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const { showToast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const response = await configClient.getWorkflowStages();
    if (!response.ok || !response.data) {
      setError(response.error?.message || "Could not load the workflow.");
      setLoading(false);
      return;
    }
    setStages(response.data.stages);
    setOccupancy(response.data.occupancy ?? {});
    setVersion(response.data.version);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const payload = useMemo(() => {
    const sorted = [...stages].sort((a, b) => a.order - b.order).map((s, idx) => ({ ...s, order: idx + 1 }));
    return sorted;
  }, [stages]);

  const validation = useMemo(
    () => (dirty || editing ? validateWorkflowStages(payload) : { valid: true, errors: [] as string[] }),
    [dirty, editing, payload],
  );

  const { nodes, edges } = useMemo(() => {
    const rawNodes: Node<StageNodeData>[] = payload.map((stage) => ({
      id: stage.id,
      type: "stage",
      position: { x: 0, y: 0 },
      data: {
        stage,
        occupancy: occupancy[stage.id] ?? 0,
        selected: selectedId === stage.id,
        editing,
      },
      draggable: false,
    }));
    const rawEdges: Edge[] = [];
    payload.forEach((stage) => {
      stage.nextStageIds.forEach((toId) => {
        if (payload.some((s) => s.id === toId)) {
          rawEdges.push({
            id: `${stage.id}->${toId}`,
            source: stage.id,
            target: toId,
            markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 },
            style: { stroke: "#7a8a99", strokeWidth: 1.5 },
          });
        }
      });
    });
    return { nodes: layoutGraph(rawNodes, rawEdges), edges: rawEdges };
  }, [payload, occupancy, selectedId, editing]);

  const updateStage = useCallback((id: string, patch: Partial<WorkflowStage>) => {
    setStages((current) => current.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    setDirty(true);
  }, []);

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!editing || !connection.source || !connection.target || connection.source === connection.target) return;
      const source = stages.find((s) => s.id === connection.source);
      if (!source || source.nextStageIds.includes(connection.target)) return;
      updateStage(source.id, { nextStageIds: [...source.nextStageIds, connection.target] });
    },
    [editing, stages, updateStage],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      if (!editing) return;
      changes.forEach((change) => {
        if (change.type !== "remove") return;
        const [from, to] = change.id.split("->");
        const source = stages.find((s) => s.id === from);
        if (!source) return;
        updateStage(from, { nextStageIds: source.nextStageIds.filter((id) => id !== to) });
      });
    },
    [editing, stages, updateStage],
  );

  const addStage = () => {
    const id = `stage-${Math.random().toString(36).slice(2, 10)}`;
    setStages((current) => [
      ...current,
      {
        id,
        name: "New stage",
        kind: "PROCESS",
        order: current.length + 1,
        nextStageIds: [],
        allowedRoles: ["INITIATOR"],
        remarksRequired: false,
      },
    ]);
    setSelectedId(id);
    setDirty(true);
  };

  const deleteStage = (id: string) => {
    setStages((current) =>
      current
        .filter((s) => s.id !== id)
        .map((s) => ({ ...s, nextStageIds: s.nextStageIds.filter((next) => next !== id) })),
    );
    setSelectedId(null);
    setDirty(true);
  };

  const moveStage = (id: string, direction: -1 | 1) => {
    setStages((current) => {
      const sorted = [...current].sort((a, b) => a.order - b.order);
      const idx = sorted.findIndex((s) => s.id === id);
      const swap = idx + direction;
      if (idx < 0 || swap < 0 || swap >= sorted.length) return current;
      [sorted[idx], sorted[swap]] = [sorted[swap], sorted[idx]];
      return sorted;
    });
    setDirty(true);
  };

  const toggleRole = (id: string, role: Role) => {
    const stage = stages.find((s) => s.id === id);
    if (!stage) return;
    const has = stage.allowedRoles.includes(role);
    updateStage(id, {
      allowedRoles: has ? stage.allowedRoles.filter((r) => r !== role) : [...stage.allowedRoles, role],
    });
  };

  const save = async () => {
    if (!canConfigure || saving || !dirty) return;
    if (reason.trim().length < 5) {
      showToast("error", "A reason of at least five characters is required to save workflow changes.");
      return;
    }
    setSaving(true);
    const response = await configClient.updateWorkflowStages(payload, reason.trim());
    setSaving(false);
    if (!response.ok || !response.data) {
      showToast("error", response.error?.message || "Could not save the workflow.");
      return;
    }
    setStages(response.data.stages);
    setVersion(response.data.version);
    setDirty(false);
    setEditing(false);
    setReason("");
    showToast("success", `Workflow saved as version ${response.data.version}.`);
    const fresh = await configClient.getWorkflowStages();
    if (fresh.data?.occupancy) setOccupancy(fresh.data.occupancy);
  };

  const selected = stages.find((s) => s.id === selectedId) ?? null;
  const sortedStages = [...stages].sort((a, b) => a.order - b.order);
  const selectedIndex = selected ? sortedStages.findIndex((s) => s.id === selected.id) : -1;

  return (
    <AppLayout>
      <div className="flex flex-col gap-4 pb-6">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-on-surface">Workflow Designer</h1>
            <p className="mt-1 max-w-3xl text-sm text-on-surface-variant">
              Visual map of the batch workflow. Nodes are stages, arrows are allowed tray movements.
              Counts show how many trays currently sit in each stage.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {canConfigure && !editing && (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="min-h-10 rounded-lg border border-outline-variant px-4 text-sm font-semibold text-on-surface hover:border-primary hover:text-primary"
              >
                Edit workflow
              </button>
            )}
            {editing && (
              <>
                <button
                  type="button"
                  onClick={addStage}
                  className="min-h-10 rounded-lg border border-outline-variant px-4 text-sm font-semibold text-on-surface hover:border-primary hover:text-primary"
                >
                  Add stage
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (dirty && !window.confirm("Discard unsaved workflow changes?")) return;
                    void load();
                    setEditing(false);
                    setDirty(false);
                    setSelectedId(null);
                                }}
                  className="min-h-10 rounded-lg border border-outline-variant px-4 text-sm font-semibold text-on-surface-variant"
                >
                  Cancel
                </button>
              </>
            )}
          </div>
        </header>

        {error && (
          <div role="alert" className="rounded-lg bg-error-container/50 p-4 text-sm text-on-error-container">{error}</div>
        )}
        {!validation.valid && editing && (
          <div role="alert" className="rounded-lg border border-error/40 bg-error-container/30 p-4 text-sm text-on-error-container">
            <p className="font-semibold">Workflow cannot be saved yet:</p>
            <ul className="mt-1 list-inside list-disc">
              {validation.errors.map((e) => <li key={e}>{e}</li>)}
            </ul>
          </div>
        )}

        <div className="relative h-[calc(100vh-19rem)] min-h-[540px] overflow-hidden rounded-xl border border-outline-variant/50 bg-surface-container-lowest">
          {loading ? (
            <div className="flex h-full items-center justify-center text-on-surface-variant">Loading workflow…</div>
          ) : (
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              onConnect={onConnect}
              onEdgesChange={onEdgesChange}
              onNodeClick={(_, node) => setSelectedId(node.id)}
              onPaneClick={() => setSelectedId(null)}
              nodesConnectable={editing}
              nodesDraggable={false}
              edgesFocusable={editing}
              deleteKeyCode={editing ? ["Backspace", "Delete"] : null}
              fitView
              fitViewOptions={{ padding: 0.15 }}
              className="bg-surface-container-low"
            >
              <Background gap={22} size={1} color="#c7d0da" />
              <Controls showInteractive={false} />
            </ReactFlow>
          )}

          {editing && selected && (
            <aside className="absolute right-3 top-3 w-72 rounded-xl border border-outline-variant bg-surface-container-lowest p-4 shadow-lg">
              <div className="flex items-start justify-between">
                <h2 className="text-sm font-semibold text-on-surface">Stage settings</h2>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="text-on-surface-variant hover:text-on-surface"
                  aria-label="Close panel"
                >
                  <span className="material-symbols-outlined text-lg">close</span>
                </button>
              </div>
              <div className="mt-3 space-y-3">
                <label className="block text-xs font-semibold uppercase text-on-surface-variant">
                  Name
                  <input
                    className="mt-1 min-h-10 w-full rounded-lg border border-outline-variant bg-surface px-3 text-sm text-on-surface"
                    value={selected.name}
                    onChange={(e) => updateStage(selected.id, { name: e.target.value })}
                  />
                </label>
                <label className="block text-xs font-semibold uppercase text-on-surface-variant">
                  Kind
                  <select
                    className="mt-1 min-h-10 w-full rounded-lg border border-outline-variant bg-surface px-3 text-sm text-on-surface disabled:opacity-60"
                    value={selected.kind}
                    disabled={selected.kind === "CORRIDOR"}
                    onChange={(e) => updateStage(selected.id, { kind: e.target.value as StageKind })}
                  >
                    {(Object.keys(KIND_META) as StageKind[]).map((k) => (
                      <option key={k} value={k}>{KIND_META[k].label}</option>
                    ))}
                  </select>
                  {selected.kind === "CORRIDOR" && (
                    <span className="mt-1 block text-[10px] font-normal normal-case text-on-surface-variant">
                      Transit stages always connect to every phase.
                    </span>
                  )}
                </label>
                <div>
                  <span className="text-xs font-semibold uppercase text-on-surface-variant">Allowed roles</span>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {ALL_ROLES.map((role) => {
                      const active = selected.allowedRoles.includes(role);
                      return (
                        <button
                          key={role}
                          type="button"
                          onClick={() => toggleRole(selected.id, role)}
                          className={`min-h-8 rounded-full border px-3 text-xs font-semibold ${
                            active
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-outline-variant text-on-surface-variant"
                          }`}
                        >
                          {role}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm text-on-surface">
                  <input
                    type="checkbox"
                    checked={selected.remarksRequired}
                    onChange={(e) => updateStage(selected.id, { remarksRequired: e.target.checked })}
                    className="h-4 w-4 accent-primary"
                  />
                  Remarks required on move
                </label>
                <div>
                  <span className="text-xs font-semibold uppercase text-on-surface-variant">Order</span>
                  <div className="mt-1 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={selectedIndex <= 0}
                      onClick={() => moveStage(selected.id, -1)}
                      className="min-h-9 rounded-lg border border-outline-variant px-3 text-xs font-semibold disabled:opacity-40"
                    >
                      Move earlier
                    </button>
                    <button
                      type="button"
                      disabled={selectedIndex < 0 || selectedIndex >= sortedStages.length - 1}
                      onClick={() => moveStage(selected.id, 1)}
                      className="min-h-9 rounded-lg border border-outline-variant px-3 text-xs font-semibold disabled:opacity-40"
                    >
                      Move later
                    </button>
                    <span className="text-xs text-on-surface-variant">#{selectedIndex + 1} of {sortedStages.length}</span>
                  </div>
                </div>
                {selected.kind !== "CORRIDOR" && (
                  <button
                    type="button"
                    onClick={() => deleteStage(selected.id)}
                    className="min-h-10 w-full rounded-lg border border-error/50 px-3 text-sm font-semibold text-error hover:bg-error-container/30"
                  >
                    Delete stage
                  </button>
                )}
                <p className="text-[11px] leading-snug text-on-surface-variant">
                  Drag from a node&apos;s right handle to another node&apos;s left handle to allow that movement.
                  Select an arrow and press Delete to remove it.
                </p>
              </div>
            </aside>
          )}
        </div>

        {editing && (
          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-outline-variant/60 bg-surface-container-lowest p-4">
            <label className="min-w-64 flex-1 text-xs font-semibold uppercase text-on-surface-variant">
              Reason for workflow change (audited)
              <input
                className="mt-1 min-h-11 w-full rounded-lg border border-outline-variant bg-surface px-3 text-sm font-normal normal-case tracking-normal text-on-surface"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                minLength={5}
                maxLength={2000}
                placeholder="e.g. Client requested an extra review step before packing"
              />
            </label>
            <button
              type="button"
              disabled={saving || !dirty || !validation.valid || reason.trim().length < 5}
              onClick={() => void save()}
              className="min-h-11 rounded-lg bg-primary px-5 text-sm font-semibold text-on-primary disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? "Saving…" : `Save workflow (v${version + 1})`}
            </button>
            {dirty && <span className="text-xs font-medium text-amber-700">Unsaved changes</span>}
          </div>
        )}

        <p className="text-xs text-on-surface-variant">
          Tray counts are a snapshot from page load. Workflow changes are versioned and written to the audit trail.
        </p>
      </div>
    </AppLayout>
  );
}
