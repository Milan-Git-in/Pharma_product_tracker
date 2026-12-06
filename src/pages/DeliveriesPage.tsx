"use client";

import React, { useCallback, useEffect, useState } from "react";
import AppLayout from "@/components/layout/AppLayout";
import { useSession } from "@/services/session";
import { deliveriesClient, type Delivery, type DeliveryStatus } from "@/services/deliveries-client";
import { fmtDateTimeFull } from "@/services/format";
import { can } from "@/services/permission";
import RecordAuditDrawer from "@/components/audit/RecordAuditDrawer";

const CAN_MANAGE = (roles?: readonly string[]) => !!roles?.includes("INITIATOR");

export default function DeliveriesPage() {
  const { currentUser } = useSession();
  const canManage = CAN_MANAGE(currentUser?.roles);
  const canViewAudit = can(currentUser, "audit.view");

  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [statusFilter, setStatusFilter] = useState<"" | DeliveryStatus>("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newCode, setNewCode] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const [newItems, setNewItems] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState("");

  // Detail / edit modal
  const [selected, setSelected] = useState<Delivery | null>(null);
  const [editCode, setEditCode] = useState("");
  const [editStatus, setEditStatus] = useState<DeliveryStatus>("ACTIVE");
  const [editNotes, setEditNotes] = useState("");
  const [editReason, setEditReason] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState("");
  const [auditOpen, setAuditOpen] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    const res = await deliveriesClient.listDeliveries({
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(search.trim() ? { q: search.trim() } : {}),
    });
    setLoading(false);
    if (res.ok && res.data) {
      setDeliveries(res.data.deliveries);
    } else {
      setNotice({ type: "err", text: res.error?.message || "Failed to load deliveries." });
    }
  }, [statusFilter, search]);

  useEffect(() => {
    const timer = setTimeout(() => void refresh(), search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [refresh, search]);

  const openCreate = () => {
    setNewCode("");
    setNewNotes("");
    setNewItems("");
    setCreateError("");
    setCreateOpen(true);
  };

  const handleCreate = async () => {
    if (createBusy) return;
    const refs = newItems
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!newCode.trim()) {
      setCreateError("Delivery code is required.");
      return;
    }
    if (refs.length === 0) {
      setCreateError("Add at least one binder/tray identifier.");
      return;
    }
    setCreateBusy(true);
    setCreateError("");
    const res = await deliveriesClient.createDelivery({
      code: newCode.trim(),
      ...(newNotes.trim() ? { notes: newNotes.trim() } : {}),
      items: refs.map((ref) => ({ ref })),
    });
    setCreateBusy(false);
    if (res.ok && res.data) {
      setCreateOpen(false);
      setNotice({ type: "ok", text: `Delivery ${res.data.code} created with ${res.data.items.length} item(s).` });
      await refresh();
    } else {
      setCreateError(res.error?.message || "Failed to create delivery.");
    }
  };

  const openDetail = (d: Delivery) => {
    setSelected(d);
    setEditCode(d.code);
    setEditStatus(d.status);
    setEditNotes(d.notes ?? "");
    setEditReason("");
    setEditError("");
  };

  const handleUpdate = async () => {
    if (!selected || editBusy) return;
    if (editReason.trim().length < 5) {
      setEditError("A reason of at least 5 characters is required for changes.");
      return;
    }
    setEditBusy(true);
    setEditError("");
    const res = await deliveriesClient.updateDelivery(selected.id, {
      code: editCode.trim(),
      status: editStatus,
      notes: editNotes.trim() || null,
      reason: editReason.trim(),
      expectedVersion: selected.version,
    });
    setEditBusy(false);
    if (res.ok && res.data) {
      setSelected(res.data);
      setEditReason("");
      setNotice({ type: "ok", text: "Delivery updated — change recorded in the audit chain." });
      await refresh();
    } else {
      setEditError(res.error?.message || "Update failed.");
    }
  };

  const statusBadge = (s: DeliveryStatus) =>
    s === "ACTIVE"
      ? "bg-secondary-container text-on-secondary-container"
      : "bg-error-container text-on-error-container";

  return (
    <AppLayout>
      <div className="flex flex-col w-full">
{/*  Header  */}
<div className="px-space-lg py-space-md bg-surface-container-lowest shadow-sm flex flex-col xl:flex-row xl:items-center xl:justify-between gap-space-md">
<div className="flex flex-col gap-0.5">
<h1 className="font-headline-lg text-headline-lg text-primary font-bold tracking-tight">Deliveries &amp; Shipment IDs</h1>
<p className="font-body-md text-body-md text-on-surface-variant max-w-3xl">
        Post-packaging shipment identifiers (e.g. IN101, CA123). Original barcodes and product IDs remain the scan/trace identity — delivery codes are shipment-level labels only.
      </p>
</div>
<div className="flex items-center flex-wrap gap-space-sm">
<div className="relative min-w-[220px]">
<span className="material-symbols-outlined absolute left-2.5 top-1/2 -translate-y-1/2 text-outline text-[16px]">search</span>
<input
  className="w-full h-10 pl-8 pr-3 text-body-sm font-body-sm rounded-lg bg-surface-container-low text-on-surface focus:outline-none focus:bg-surface-container-lowest"
  onChange={(e) => setSearch(e.target.value)}
  placeholder="Search code, lot, batch, product…"
  type="text"
  value={search}
/>
</div>
<div className="flex items-center bg-surface-container-low p-0.5 rounded-lg">
{(["", "ACTIVE", "RETURNED"] as const).map((f) => (
<button
  className={`px-2.5 py-1 text-label-sm font-label-sm rounded font-semibold ${statusFilter === f ? "bg-surface-container-lowest text-primary shadow-xs" : "text-on-surface-variant hover:text-on-surface font-medium"}`}
  key={f || "ALL"}
  onClick={() => setStatusFilter(f)}
  type="button"
>
  {f === "" ? "All" : f === "ACTIVE" ? "Active" : "Returned"}
</button>
))}
</div>
<button
  className="min-h-[44px] px-space-md rounded-lg bg-primary-container hover:bg-primary text-on-primary font-body-sm text-body-sm font-semibold transition-colors flex items-center gap-space-xs shadow-sm disabled:opacity-50"
  disabled={!canManage}
  onClick={openCreate}
  title={canManage ? "Create a delivery shipment" : "Only initiators can manage deliveries"}
  type="button"
>
<span className="material-symbols-outlined text-[18px]">add_circle</span>
<span>New Delivery</span>
</button>
</div>
</div>
{notice && (
<div className={`mx-space-lg mt-space-sm p-space-sm rounded-lg flex items-center gap-space-sm ${notice.type === "ok" ? "bg-secondary-container/40 text-on-secondary-container" : "bg-error-container/50 text-on-error-container"}`}>
<span className="material-symbols-outlined text-[18px]">{notice.type === "ok" ? "check_circle" : "error"}</span>
<span className="font-body-sm text-body-sm font-semibold">{notice.text}</span>
<button className="ml-auto min-h-[32px] px-2 font-label-sm text-label-sm" onClick={() => setNotice(null)} type="button">Dismiss</button>
</div>
)}
{/*  Registry Table  */}
<div className="p-space-lg">
<div className="bg-surface-container-lowest rounded-xl shadow-sm overflow-hidden flex flex-col">
{loading && (
<div className="py-10 px-space-md text-center text-on-surface-variant font-body-sm">Loading deliveries…</div>
)}
{!loading && deliveries.length === 0 && (
<div className="py-10 px-space-md text-center text-on-surface-variant font-body-sm">No deliveries match the current filter.</div>
)}
{!loading && deliveries.length > 0 && (
<div className="grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-3">
{deliveries.map((d) => {
  const returned = d.status === "RETURNED";
  const products = Array.from(new Set(d.items.map((i) => i.productName).filter(Boolean)));
  return (
    <article
      key={d.id}
      className={`flex flex-col rounded-xl border p-4 transition hover:shadow-md ${
        returned
          ? "border-error/30 bg-error-container/10"
          : "border-outline-variant/50 bg-surface-container-lowest hover:border-primary/40"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span className="font-label-md text-label-md font-mono font-bold text-primary">{d.code}</span>
          {d.notes && <p className="mt-0.5 truncate font-caption text-caption text-on-surface-variant">{d.notes}</p>}
        </div>
        <span className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-label-sm text-label-sm font-semibold ${statusBadge(d.status)}`}>
          <span className="material-symbols-outlined text-[13px]">{returned ? "assignment_return" : "local_shipping"}</span>
          {d.status}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {products.slice(0, 3).map((p) => (
          <span key={p} className="rounded bg-surface-container px-2 py-0.5 font-caption text-caption text-on-surface-variant">{p}</span>
        ))}
        {products.length > 3 && (
          <span className="rounded bg-surface-container px-2 py-0.5 font-caption text-caption text-on-surface-variant">+{products.length - 3} more</span>
        )}
      </div>
      <p className="mt-2 font-caption text-caption text-on-surface-variant">
        {d.items.length} item{d.items.length === 1 ? "" : "s"}
        {d.items.length > 0 && (
          <span className="text-outline">
            {" · "}
            {d.items.slice(0, 3).map((i) => (i.trayId ? `Tray ${i.trayNumber ?? "?"}` : i.lotNo)).join(", ")}
            {d.items.length > 3 ? ` +${d.items.length - 3}` : ""}
          </span>
        )}
      </p>

      <div className="mt-auto pt-3 flex items-center justify-between gap-2 border-t border-outline-variant/30">
        <div className="min-w-0">
          <div className="truncate font-label-sm text-label-sm text-on-surface">{fmtDateTimeFull(new Date(d.createdAt))}</div>
          <div className="truncate font-caption text-caption text-outline">{d.createdByName}</div>
        </div>
        <button
          className="min-h-[44px] px-3 rounded-lg bg-surface-container-low hover:bg-surface-container text-primary font-label-sm text-label-sm font-semibold transition-colors shrink-0"
          onClick={() => openDetail(d)}
          type="button"
        >
          {canManage ? "Manage" : "View"}
        </button>
      </div>
    </article>
  );
})}
</div>
)}
<div className="p-space-md bg-surface-container-low/30 flex items-center justify-between text-outline text-caption font-caption">
<span>{deliveries.length} delivery record(s)</span>
<span>Codes are free-text, globally unique, and changeable only by initiators with an audited reason.</span>
</div>
</div>
</div>
{/*  Create Modal  */}
{createOpen && (
<div className="fixed inset-0 z-50 flex items-center justify-center p-space-md bg-inverse-surface/60 backdrop-blur-sm">
<div className="w-full max-w-xl bg-surface-container-lowest rounded-2xl shadow-xl overflow-hidden flex flex-col">
<div className="p-space-lg bg-surface-container-low/80 flex items-start gap-space-md">
<div className="w-10 h-10 rounded-xl bg-primary-container text-on-primary flex items-center justify-center shrink-0">
<span className="material-symbols-outlined text-[24px]">local_shipping</span>
</div>
<div className="flex-1">
<h3 className="font-headline-sm text-headline-sm text-on-surface font-bold">New Delivery Shipment</h3>
<p className="font-body-sm text-body-sm text-on-surface-variant mt-1">
            Assign a shipment code (e.g. IN101, CA123) to packed binders/trays. Only items at a final stage are eligible.
          </p>
</div>
<button className="min-h-[44px] min-w-[44px] rounded-lg text-outline hover:text-on-surface flex items-center justify-center" onClick={() => setCreateOpen(false)} type="button">
<span className="material-symbols-outlined text-[20px]">close</span>
</button>
</div>
<div className="p-space-lg flex flex-col gap-space-md">
<div className="flex flex-col gap-1">
<label className="font-body-sm text-body-sm font-semibold text-on-surface" htmlFor="dlv-code">Delivery Code *</label>
<input
  className="h-11 px-space-md text-body-md font-body-md rounded-lg bg-surface-container-lowest text-on-surface focus:outline-none focus:bg-surface-container-low font-mono"
  id="dlv-code"
  maxLength={100}
  onChange={(e) => setNewCode(e.target.value)}
  placeholder="IN101 / CA123 / 631 …"
  type="text"
  value={newCode}
/>
</div>
<div className="flex flex-col gap-1">
<label className="font-body-sm text-body-sm font-semibold text-on-surface" htmlFor="dlv-items">Contents — one identifier per line *</label>
<textarea
  className="w-full p-2.5 text-body-sm font-body-sm rounded-lg bg-surface-container-lowest text-on-surface focus:outline-none focus:bg-surface-container-low resize-none font-mono"
  id="dlv-items"
  placeholder={"Binder ID, lot no, batch no, tray ID, or scanned barcode — one per line\nbnd-…-tray-0001\nLT-26A017"}
  rows={5}
  value={newItems}
  onChange={(e) => setNewItems(e.target.value)}
/>
<span className="font-caption text-caption text-on-surface-variant">Whole-binder refs include all trays implicitly; tray refs ship that tray only.</span>
</div>
<div className="flex flex-col gap-1">
<label className="font-body-sm text-body-sm font-semibold text-on-surface" htmlFor="dlv-notes">Notes (optional)</label>
<input
  className="h-10 px-space-md text-body-sm font-body-sm rounded-lg bg-surface-container-lowest text-on-surface focus:outline-none focus:bg-surface-container-low"
  id="dlv-notes"
  maxLength={2000}
  onChange={(e) => setNewNotes(e.target.value)}
  placeholder="Destination, order ref, carrier…"
  type="text"
  value={newNotes}
/>
</div>
{createError && <p className="font-caption text-caption text-error font-semibold" role="alert">{createError}</p>}
</div>
<div className="p-space-md bg-surface-container-low flex items-center justify-end gap-space-sm">
<button className="min-h-[44px] px-space-md rounded-lg bg-surface-container text-on-surface font-body-sm text-body-sm font-semibold hover:bg-surface-variant" onClick={() => setCreateOpen(false)} type="button">Cancel</button>
<button
  className="min-h-[44px] px-space-lg rounded-lg bg-primary-container hover:bg-primary text-on-primary font-body-sm text-body-sm font-bold flex items-center gap-space-xs disabled:opacity-50"
  disabled={createBusy}
  onClick={() => void handleCreate()}
  type="button"
>
<span className="material-symbols-outlined text-[18px]">{createBusy ? "hourglass_top" : "check"}</span>
<span>{createBusy ? "Creating…" : "Create Delivery"}</span>
</button>
</div>
</div>
</div>
)}
{/*  Detail / Edit Modal  */}
{selected && (
<div className="fixed inset-0 z-50 flex items-center justify-center p-space-md bg-inverse-surface/60 backdrop-blur-sm">
<div className="w-full max-w-2xl bg-surface-container-lowest rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
<div className="p-space-lg bg-surface-container-low/80 flex items-start gap-space-md">
<div className="w-10 h-10 rounded-xl bg-secondary-container text-on-secondary-container flex items-center justify-center shrink-0">
<span className="material-symbols-outlined text-[24px]">local_shipping</span>
</div>
<div className="flex-1 min-w-0">
<div className="flex items-center gap-2 flex-wrap">
<h3 className="font-headline-sm text-headline-sm text-on-surface font-bold font-mono">{selected.code}</h3>
<span className={`px-2 py-0.5 rounded-full font-label-sm text-label-sm font-semibold ${statusBadge(selected.status)}`}>{selected.status}</span>
</div>
<p className="font-body-sm text-body-sm text-on-surface-variant mt-1">
            Created {fmtDateTimeFull(new Date(selected.createdAt))} by {selected.createdByName} • v{selected.version}
          </p>
</div>
{canViewAudit && (
<button
  className="min-h-[44px] px-3 rounded-lg border border-outline-variant text-primary font-label-sm text-label-sm font-semibold hover:bg-surface-container flex items-center gap-1"
  onClick={() => setAuditOpen(true)}
  title="View audit trail for this delivery"
  type="button"
>
<span className="material-symbols-outlined text-[18px]">history</span>
<span>Audit</span>
</button>
)}
<button className="min-h-[44px] min-w-[44px] rounded-lg text-outline hover:text-on-surface flex items-center justify-center" onClick={() => setSelected(null)} type="button">
<span className="material-symbols-outlined text-[20px]">close</span>
</button>
</div>
<div className="p-space-lg overflow-y-auto flex flex-col gap-space-md">
{/*  Contents (immutable)  */}
<div className="rounded-lg border border-outline-variant overflow-hidden">
<div className="px-space-md py-2 bg-surface-container-low font-caption text-caption text-on-surface-variant uppercase tracking-wider">
            Shipment contents (immutable after creation)
          </div>
<table className="w-full text-left">
<tbody className="divide-y divide-surface-container font-body-sm text-body-sm">
{selected.items.map((item) => (
<tr key={item.id}>
<td className="py-2 px-space-md font-semibold text-on-surface">{item.productName}<span className="text-on-surface-variant font-normal"> • {item.strength}</span></td>
<td className="py-2 px-space-sm font-mono text-label-sm text-primary">{item.lotNo} / {item.batchNo}</td>
<td className="py-2 px-space-sm font-mono text-label-sm text-on-surface-variant">{item.trayId ? `Tray ${item.trayNumber ?? "?"}` : "Whole binder"}</td>
</tr>
))}
</tbody>
</table>
</div>
{/*  Edit form — initiators only  */}
{canManage ? (
<div className="flex flex-col gap-space-sm p-space-sm rounded-lg bg-surface-container-low">
<div className="font-caption text-caption text-on-surface-variant uppercase tracking-wider font-semibold">Change code / status / notes</div>
<div className="grid grid-cols-1 sm:grid-cols-2 gap-space-sm">
<div className="flex flex-col gap-1">
<label className="font-body-sm text-body-sm font-semibold text-on-surface" htmlFor="edit-code">Delivery Code</label>
<input className="h-10 px-space-md text-body-sm font-body-sm rounded-lg bg-surface-container-lowest text-on-surface font-mono focus:outline-none" id="edit-code" maxLength={100} onChange={(e) => setEditCode(e.target.value)} type="text" value={editCode}/>
</div>
<div className="flex flex-col gap-1">
<label className="font-body-sm text-body-sm font-semibold text-on-surface" htmlFor="edit-status">Status</label>
<select className="h-10 px-space-md text-body-sm font-body-sm rounded-lg bg-surface-container-lowest text-on-surface focus:outline-none" id="edit-status" onChange={(e) => setEditStatus(e.target.value as DeliveryStatus)} value={editStatus}>
<option value="ACTIVE">ACTIVE</option>
<option value="RETURNED">RETURNED</option>
</select>
</div>
</div>
<div className="flex flex-col gap-1">
<label className="font-body-sm text-body-sm font-semibold text-on-surface" htmlFor="edit-notes">Notes</label>
<input className="h-10 px-space-md text-body-sm font-body-sm rounded-lg bg-surface-container-lowest text-on-surface focus:outline-none" id="edit-notes" maxLength={2000} onChange={(e) => setEditNotes(e.target.value)} type="text" value={editNotes}/>
</div>
<div className="flex flex-col gap-1">
<label className="font-body-sm text-body-sm font-semibold text-on-surface" htmlFor="edit-reason">Reason for change * <span className="text-on-surface-variant font-normal">(audit trail)</span></label>
<input className="h-10 px-space-md text-body-sm font-body-sm rounded-lg bg-surface-container-lowest text-on-surface focus:outline-none" id="edit-reason" maxLength={2000} onChange={(e) => setEditReason(e.target.value)} placeholder="e.g. Returned from IN distributor; reshipped to CA order" type="text" value={editReason}/>
</div>
{editError && <p className="font-caption text-caption text-error font-semibold" role="alert">{editError}</p>}
<button
  className="min-h-[44px] px-space-md rounded-lg bg-primary-container hover:bg-primary text-on-primary font-body-sm text-body-sm font-bold flex items-center justify-center gap-space-xs disabled:opacity-50"
  disabled={editBusy || !editReason.trim()}
  onClick={() => void handleUpdate()}
  type="button"
>
<span className="material-symbols-outlined text-[18px]">{editBusy ? "hourglass_top" : "save"}</span>
<span>{editBusy ? "Saving…" : "Save Changes"}</span>
</button>
</div>
) : (
<div className="p-space-sm rounded-lg bg-surface-container-low font-caption text-caption text-on-surface-variant flex items-center gap-2">
<span className="material-symbols-outlined text-[16px]">lock</span>
Only initiators can change delivery codes or status.
</div>
)}
</div>
</div>
</div>
)}
      </div>
      {selected && canViewAudit && (
        <RecordAuditDrawer
          isOpen={auditOpen}
          onClose={() => setAuditOpen(false)}
          entityId={selected.id}
          entityType="DELIVERY"
          entityTitle={`Delivery ${selected.code}`}
        />
      )}
    </AppLayout>
  );
}
