"use client";

import React, { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import JsBarcode from "jsbarcode";
import AppLayout from "@/components/layout/AppLayout";
import { bindersClient } from "@/services/binders-client";
import { mastersClient } from "@/services/masters-client";
import { Binder, Location, ProductTray, Rack, RackRow, StorageCrate } from "@/domain/types";
import { calculateCrateOccupancy } from "@/domain/storage";
import { can } from "@/services/permission";
import { useSession } from "@/services/session";

type Hierarchy = {
  coldRooms: Location[];
  locations: Location[];
  racks: Rack[];
  rows: RackRow[];
  crates: StorageCrate[];
  trays: ProductTray[];
  binders: Binder[];
};

const fieldClass = "mt-1 min-h-10 w-full rounded-lg border border-outline-variant bg-surface px-3 text-sm text-on-surface";
const normalizeSearch = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

const BarcodeLabel: React.FC<{ value: string }> = ({ value }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [renderError, setRenderError] = useState(false);

  useEffect(() => {
    if (!svgRef.current) return;
    try {
      JsBarcode(svgRef.current, value, { format: "CODE128", displayValue: true, height: 28, fontSize: 10, margin: 3 });
      setRenderError(false);
    } catch (error) {
      console.error("Could not render storage barcode:", error);
      setRenderError(true);
    }
  }, [value]);

  return renderError
    ? <span role="alert" className="text-xs text-error">Barcode preview unavailable · {value}</span>
    : <svg ref={svgRef} role="img" aria-label={`Barcode ${value}`} className="max-w-full" />;
};

export default function ColdRoomMapPage() {
  const { currentUser, term } = useSession();
  const [hierarchy, setHierarchy] = useState<Hierarchy | null>(null);
  const [query, setQuery] = useState(() => {
    if (typeof window === "undefined") return "";
    const hashQuery = window.location.hash.split("?")[1] || "";
    return new URLSearchParams(window.location.search).get("search") ||
      new URLSearchParams(hashQuery).get("search") || "";
  });
  const [scanResult, setScanResult] = useState<{ entityType?: string; details?: string } | null>(null);
  const [rackCode, setRackCode] = useState("");
  const [coldRoomId, setColdRoomId] = useState("");
  const [rowCount, setRowCount] = useState("3");
  const [crateCode, setCrateCode] = useState("");
  const [setupReason, setSetupReason] = useState("");
  const [moveReasons, setMoveReasons] = useState<Record<string, string>>({});
  const [crateEditor, setCrateEditor] = useState<StorageCrate | null>(null);
  const [trayScan, setTrayScan] = useState("");
  const [pendingTrayAdds, setPendingTrayAdds] = useState<ProductTray[]>([]);
  const [pendingTrayRemovals, setPendingTrayRemovals] = useState<ProductTray[]>([]);
  const [crateChangeReason, setCrateChangeReason] = useState("");
  const [crateModalError, setCrateModalError] = useState("");
  const [crateModalBusy, setCrateModalBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [lookupRevision, setLookupRevision] = useState(0);
  const hierarchySectionRef = useRef<HTMLElement>(null);

  const canConfigure = can(currentUser, "master.manage");
  const canMove = can(currentUser, "movement.perform") || canConfigure;
  const canEditTray = can(currentUser, "binder.edit") || can(currentUser, "movement.perform");

  const reload = async () => {
    const response = await mastersClient.getStorageHierarchy();
    if (!response.ok || !response.data) {
      setError(response.error?.message || "Could not load cold-room inventory.");
      return;
    }
    setHierarchy(response.data);
    setColdRoomId((current) => current || response.data!.coldRooms.find((room) => room.active)?.id || "");
    setError("");
  };

  useEffect(() => {
    void reload();
  }, []);

  const binderById = useMemo(
    () => new Map((hierarchy?.binders || []).map((binder) => [binder.id, binder])),
    [hierarchy?.binders]
  );
  const q = query.trim().toLowerCase();
  const normalizedQuery = normalizeSearch(query);

  const filteredRoomIds = useMemo(() => {
    if (!hierarchy || !normalizedQuery) return null;
    const rooms = new Set<string>();
    const racks = new Set<string>();
    const rows = new Set<string>();
    const crates = new Set<string>();
    const trays = new Set<string>();
    const binders = new Set<string>();
    const areaIds = new Set<string>();
    const match = (...values: Array<string | undefined>) =>
      values.some((value) => value && normalizeSearch(value).includes(normalizedQuery));

    hierarchy.coldRooms.forEach((room) => {
      if (match(room.code, room.barcode, room.name)) rooms.add(room.id);
    });
    hierarchy.locations.filter((location) => location.type === "AREA").forEach((location) => {
      if (match(location.code, location.name)) areaIds.add(location.id);
    });
    hierarchy.racks.forEach((rack) => {
      if (match(rack.code, rack.barcode)) racks.add(rack.id);
    });
    hierarchy.rows.forEach((row) => {
      if (match(row.code, row.barcode)) rows.add(row.id);
    });
    hierarchy.crates.forEach((crate) => {
      if (match(crate.code, crate.barcode)) crates.add(crate.id);
    });
    hierarchy.trays.forEach((tray) => {
      if (match(tray.barcode, String(tray.trayNumber))) trays.add(tray.id);
    });
    hierarchy.binders.forEach((binder) => {
      if (match(binder.productName, binder.productCode, binder.strength, binder.lotNo, binder.batchNo, binder.barcode)) {
        binders.add(binder.id);
      }
    });

    hierarchy.racks.forEach((rack) => {
      if (rooms.has(rack.coldRoomId)) racks.add(rack.id);
    });
    hierarchy.rows.forEach((row) => {
      if (racks.has(row.rackId)) rows.add(row.id);
    });
    hierarchy.crates.forEach((crate) => {
      if (areaIds.has(crate.locationId || "")) crates.add(crate.id);
      if (rooms.has(crate.locationId || "")) crates.add(crate.id);
    });
    hierarchy.crates.forEach((crate) => {
      if (rows.has(crate.rowId || "")) crates.add(crate.id);
    });
    hierarchy.trays.forEach((tray) => {
      if (binders.has(tray.binderId)) trays.add(tray.id);
      if (trays.has(tray.id) && tray.locationId && hierarchy.coldRooms.some((room) => room.id === tray.locationId)) {
        rooms.add(tray.locationId);
      }
      if (trays.has(tray.id) && tray.crateId) crates.add(tray.crateId);
      if (tray.crateId && crates.has(tray.crateId)) trays.add(tray.id);
    });
    hierarchy.crates.forEach((crate) => {
      if (crate.rowId && crates.has(crate.id)) rows.add(crate.rowId);
    });
    hierarchy.rows.forEach((row) => {
      if (rows.has(row.id)) racks.add(row.rackId);
    });
    hierarchy.racks.forEach((rack) => {
      if (racks.has(rack.id)) rooms.add(rack.coldRoomId);
    });

    return { rooms, racks, rows, crates, trays, binders, areas: areaIds };
  }, [hierarchy, normalizedQuery]);

  useEffect(() => {
    if (lookupRevision) hierarchySectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [lookupRevision]);

  const performLookup = async (event?: FormEvent) => {
    event?.preventDefault();
    const value = query.trim();
    setScanResult(null);
    setNotice("");
    if (!value) {
      setError("Enter a product, tray, crate, rack row, rack, or cold-room code/barcode.");
      return;
    }
    setLookupRevision((revision) => revision + 1);
    const normalizedValue = normalizeSearch(value);
    const matchingRack = hierarchy?.racks.find((rack) =>
      normalizeSearch(rack.code) === normalizedValue || normalizeSearch(rack.barcode) === normalizedValue
    );
    const response = await mastersClient.resolveBarcode(matchingRack?.barcode || value);
    if (!response.ok) {
      setError(response.error?.message || "Lookup failed.");
      return;
    }
    if (response.data?.found) {
      setScanResult({ entityType: response.data.entityType, details: response.data.details });
      setError("");
    } else if (filteredRoomIds && Object.values(filteredRoomIds).some((set) => set.size > 0)) {
      setError("");
    } else {
      setError("No matching product or storage barcode was found.");
    }
  };

  const createRack = async (event: FormEvent) => {
    event.preventDefault();
    if (!currentUser || busy) return;
    setBusy(true);
    const response = await mastersClient.createStorageRack(
      { code: rackCode, coldRoomId, rowCount: Number(rowCount) },
      setupReason
    );
    setBusy(false);
    if (!response.ok) {
      setError(response.error?.message || "Could not create rack.");
      return;
    }
    setRackCode("");
    setSetupReason("");
    setNotice(`${response.data!.rack.code} created with ${response.data!.rows.length} barcode-labelled rows.`);
    await reload();
  };

  const createCrate = async (event: FormEvent) => {
    event.preventDefault();
    if (!currentUser || busy) return;
    setBusy(true);
    const response = await mastersClient.createStorageCrate({ code: crateCode }, setupReason);
    setBusy(false);
    if (!response.ok) {
      setError(response.error?.message || "Could not create crate.");
      return;
    }
    setCrateCode("");
    setSetupReason("");
    setNotice(`Crate ${response.data!.crate.code} created with barcode ${response.data!.crate.barcode}.`);
    await reload();
  };

  const moveCrate = async (crate: StorageCrate, destinationValue: string) => {
    if (!currentUser) return;
    const reason = moveReasons[crate.id] || "";
    const destination = destinationValue.startsWith("row:")
      ? { rowId: destinationValue.slice("row:".length) }
      : destinationValue.startsWith("location:")
        ? { locationId: destinationValue.slice("location:".length) }
        : null;
    if (!destination) {
      setError("Select a rack row or location before moving the crate.");
      return;
    }
    setBusy(true);
    const response = await bindersClient.moveStorageCrate(crate.id, destination, reason);
    setBusy(false);
    if (!response.ok) {
      setError(response.error?.message || "Could not move crate.");
      return;
    }
    setNotice(`${crate.code} location updated.`);
    setMoveReasons((current) => ({ ...current, [crate.id]: "" }));
    await reload();
  };

  const openCrateEditor = (crate: StorageCrate, removeTray?: ProductTray) => {
    setCrateEditor(crate);
    setTrayScan("");
    setPendingTrayAdds([]);
    setPendingTrayRemovals(removeTray ? [removeTray] : []);
    setCrateChangeReason("");
    setCrateModalError("");
  };

  const addScannedTray = async (event: FormEvent) => {
    event.preventDefault();
    if (!crateEditor) return;
    const code = trayScan.trim();
    if (!code) {
      setCrateModalError("Scan or enter a tray barcode first.");
      return;
    }
    const response = await mastersClient.resolveBarcode(code);
    if (!response.ok || !response.data?.found) {
      setCrateModalError(response.error?.message || `No tray matches "${code}".`);
      return;
    }
    if (response.data.entityType !== "TRAY" || !response.data.entity?.id) {
      setCrateModalError("That code is not an individual tray barcode.");
      return;
    }
    const tray = response.data.entity as ProductTray;
    const alreadyInThisCrate = hierarchy?.trays.some(
      (item) => item.id === tray.id && item.crateId === crateEditor.id
    );
    if (alreadyInThisCrate && !pendingTrayRemovals.some((item) => item.id === tray.id)) {
      setCrateModalError(`${tray.barcode} is already in ${crateEditor.code}.`);
      return;
    }
    if (pendingTrayAdds.some((item) => item.id === tray.id)) {
      setCrateModalError(`${tray.barcode} is already in the pending list.`);
      return;
    }
    if (alreadyInThisCrate) {
      setPendingTrayRemovals((current) => current.filter((item) => item.id !== tray.id));
    } else {
      const currentCrateTrays = (hierarchy?.trays || []).filter(
        (item) => item.crateId === crateEditor.id && !pendingTrayRemovals.some((removed) => removed.id === item.id)
      );
      const candidateTrays = [...currentCrateTrays, ...pendingTrayAdds, tray];
      const productKeys = candidateTrays.map((item) => {
        const binder = binderById.get(item.binderId);
        const code = binder?.productCode?.trim().toUpperCase();
        if (code) return `CODE:${code}`;
        const name = binder?.productName.trim().replace(/\s+/g, " ").toUpperCase();
        return name ? `NAME:${name}|STRENGTH:${binder?.strength.trim().replace(/\s+/g, " ").toUpperCase()}` : undefined;
      });
      if (productKeys.some((key) => !key)) {
        setCrateModalError("A tray's product could not be verified, so it cannot be added.");
        return;
      }
      if (new Set(productKeys).size > 1) {
        const currentProduct = binderById.get(candidateTrays[0]?.binderId)?.productName || "another product";
        const scannedProduct = binderById.get(tray.binderId)?.productName || "this product";
        setCrateModalError(`A pallet can contain trays from only one product. ${crateEditor.code} already contains ${currentProduct}; ${scannedProduct} cannot be added.`);
        return;
      }
      setPendingTrayAdds((current) => [...current, tray]);
    }
    setTrayScan("");
    setCrateModalError("");
  };

  const saveCrateContents = async (event: FormEvent) => {
    event.preventDefault();
    if (!currentUser || !crateEditor) return;
    setCrateModalBusy(true);
    setCrateModalError("");
    const response = await bindersClient.updateStorageCrateContents(
      crateEditor.id,
      {
        addTrayIds: pendingTrayAdds.map((tray) => tray.id),
        removeTrayIds: pendingTrayRemovals.map((tray) => tray.id),
      },
      crateChangeReason
    );
    setCrateModalBusy(false);
    if (!response.ok || !response.data) {
      setCrateModalError(response.error?.message || "Could not update crate contents.");
      return;
    }
    setNotice(`${crateEditor.code} contents updated: ${response.data.added.length} added, ${response.data.removed.length} removed.`);
    setCrateEditor(null);
    await reload();
  };

  const locations = hierarchy?.coldRooms.filter((room) => room.active) || [];
  const allStorageLocations = hierarchy?.locations.filter((location) => location.active) || [];
  const areas = allStorageLocations.filter((location) => location.type === "AREA");
  const allRows = hierarchy?.rows.filter((row) => row.active) || [];
  const allCrates = hierarchy?.crates.filter((crate) => crate.active) || [];
  const allTrays = hierarchy?.trays || [];
  const unplacedCrates = allCrates.filter((crate) => !crate.rowId && !crate.locationId);
  const visibleUnplacedCrates = unplacedCrates.filter(
    (crate) => !filteredRoomIds || filteredRoomIds.crates.has(crate.id)
  );

  return (
    <AppLayout screenCode="S10">
      <div className="mx-auto max-w-7xl space-y-6 pb-10">
        <header>
          <p className="font-mono text-xs font-semibold text-primary">S10 · BARCODE STORAGE MAP</p>
          <h1 className="mt-1 text-2xl font-bold text-on-surface">{term("coldRoom")} inventory &amp; trace</h1>
          <p className="mt-2 text-sm text-on-surface-variant">
            Trace products through {term("coldRoom")}, rack, row, crate, and individually barcoded trays. Scan or search any level to reveal its contents.
          </p>
        </header>

        {(error || notice) && (
          <div role={error ? "alert" : "status"} className={`rounded-lg p-3 text-sm ${error ? "bg-error-container/50 text-on-error-container" : "bg-secondary-container/40 text-on-surface"}`}>
            {error || notice}
          </div>
        )}

        <section className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4 shadow-sm">
          <form onSubmit={performLookup} className="flex flex-col gap-3 sm:flex-row">
            <label className="sr-only" htmlFor="storage-search">Product or storage barcode search</label>
            <input id="storage-search" value={query} onChange={(event) => { setQuery(event.target.value); setScanResult(null); setError(""); }}
              className={`${fieldClass} mt-0 flex-1`} placeholder="Search product / lot / batch or scan tray, crate, row, rack, cold-room barcode" />
            <button type="submit" className="min-h-10 rounded-lg bg-primary px-5 text-sm font-semibold text-on-primary">Search / scan</button>
            {q && <button type="button" onClick={() => { setQuery(""); setScanResult(null); setError(""); }}
              className="min-h-10 rounded-lg border border-outline-variant px-4 text-sm font-semibold text-on-surface">Clear</button>}
          </form>
          {scanResult && (
            <div className="mt-3 rounded-lg bg-primary-container/30 p-3 text-sm text-on-surface">
              <span className="font-semibold">{scanResult.entityType} found</span>
              <span className="ml-2">{scanResult.details}</span>
            </div>
          )}
          {q && filteredRoomIds && (
            <p role="status" className="mt-3 text-xs text-on-surface-variant">
              {Object.values(filteredRoomIds).some((matches) => matches.size > 0)
                ? `Showing matching hierarchy: ${filteredRoomIds.rooms.size} rooms · ${filteredRoomIds.racks.size} racks · ${filteredRoomIds.rows.size} rows · ${filteredRoomIds.crates.size} crates · ${filteredRoomIds.trays.size} trays.`
                : `No storage hierarchy matches "${query}".`}
            </p>
          )}
          <p className="mt-2 text-xs text-on-surface-variant">Barcode scanners that type into the field are supported; press Enter to search.</p>
        </section>

        <section className="grid gap-3 sm:grid-cols-4">
          {[
            ["Cold rooms", locations.length],
            ["Racks", (hierarchy?.racks || []).filter((item) => item.active).length],
            ["Crates", allCrates.length],
            ["Trays", allTrays.length],
          ].map(([label, count]) => (
            <div key={label} className="rounded-lg border border-outline-variant/50 bg-surface-container-lowest p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">{label}</p>
              <p className="mt-1 text-2xl font-bold text-on-surface">{count}</p>
            </div>
          ))}
        </section>

        {canConfigure && (
          <section className="grid gap-4 lg:grid-cols-2">
            <form onSubmit={createRack} className="space-y-3 rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4">
              <h2 className="font-semibold text-on-surface">Create rack and barcode rows</h2>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="text-xs font-semibold text-on-surface-variant">Rack code
                  <input required value={rackCode} onChange={(event) => setRackCode(event.target.value)} className={fieldClass} placeholder="RACK-A" />
                </label>
                <label className="text-xs font-semibold text-on-surface-variant">{term("coldRoom")}
                  <select required value={coldRoomId} onChange={(event) => setColdRoomId(event.target.value)} className={fieldClass}>
                    <option value="">Select</option>{locations.map((room) => <option key={room.id} value={room.id}>{room.code} · {room.name}</option>)}
                  </select>
                </label>
                <label className="text-xs font-semibold text-on-surface-variant">Number of rows
                  <input required type="number" min={1} max={100} value={rowCount} onChange={(event) => setRowCount(event.target.value)} className={fieldClass} />
                </label>
              </div>
              <label className="block text-xs font-semibold text-on-surface-variant">Reason for creating storage
                <input required minLength={5} value={setupReason} onChange={(event) => setSetupReason(event.target.value)} className={fieldClass} placeholder="At least 5 characters" />
              </label>
              <button disabled={busy || !coldRoomId} className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary disabled:opacity-50">Create rack + row barcodes</button>
            </form>
            <form onSubmit={createCrate} className="space-y-3 rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4">
              <h2 className="font-semibold text-on-surface">Create crate barcode</h2>
              <label className="block text-xs font-semibold text-on-surface-variant">Crate code
                <input required value={crateCode} onChange={(event) => setCrateCode(event.target.value)} className={fieldClass} placeholder="CRATE-001" />
              </label>
              <label className="block text-xs font-semibold text-on-surface-variant">Reason for creating storage
                <input required minLength={5} value={setupReason} onChange={(event) => setSetupReason(event.target.value)} className={fieldClass} placeholder="At least 5 characters" />
              </label>
              <button disabled={busy} className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary disabled:opacity-50">Create crate barcode</button>
            </form>
          </section>
        )}

        <section ref={hierarchySectionRef} className="scroll-mt-6 space-y-4">
          {hierarchy?.coldRooms.filter((room) =>
            !filteredRoomIds || filteredRoomIds.rooms.has(room.id)
          ).map((room) => {
              const allRoomRacks = hierarchy.racks.filter((rack) => rack.coldRoomId === room.id && rack.active);
              const roomRacks = allRoomRacks.filter((rack) => !filteredRoomIds || filteredRoomIds.racks.has(rack.id));
              const roomRowIds = hierarchy.rows
                .filter((row) => row.active && allRoomRacks.some((rack) => rack.id === row.rackId))
                .map((row) => row.id);
              const roomCrates = allCrates.filter((crate) =>
                (crate.rowId && roomRowIds.includes(crate.rowId)) ||
                crate.locationId === room.id
              );
              const roomTrays = allTrays.filter((tray) =>
                (tray.crateId && roomCrates.some((crate) => crate.id === tray.crateId)) ||
                (!tray.crateId && tray.locationId === room.id)
              );
              const roomQuantity = roomTrays.reduce((total, tray) => total + (tray.quantity || 0), 0);
              const roomOccupancy = calculateCrateOccupancy(roomCrates.length, room.peakCrateCount || 0);
            const looseCrates = allCrates.filter((crate) =>
              !crate.rowId &&
              crate.locationId === room.id &&
              (!filteredRoomIds || filteredRoomIds.crates.has(crate.id))
            );
            return (
              <article key={room.id} className="overflow-hidden rounded-xl border border-outline-variant/50 bg-surface-container-lowest shadow-sm">
                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-outline-variant/50 bg-surface-container-low p-4">
                  <div>
                    <h2 className="font-semibold text-on-surface">{room.name}</h2>
                    <p className="font-mono text-xs text-on-surface-variant">{room.code} · Room barcode {room.barcode || room.code}</p>
                    <BarcodeLabel value={room.barcode || room.code} />
                  </div>
                  <span className="rounded-full bg-primary-container/40 px-3 py-1 text-xs font-semibold text-primary">
                    Occupancy {roomOccupancy.currentCrates}/{roomOccupancy.peakCrates} crates ({roomOccupancy.percent}% of peak) · {allRoomRacks.length} racks · {roomTrays.length} trays · Quantity {roomQuantity}
                  </span>
                </header>
                <div className="space-y-4 p-4">
                  {roomRacks.length === 0 && <p className="text-sm text-on-surface-variant">No matching racks in this room.</p>}
                  {roomRacks.map((rack) => {
                    const allRackRows = allRows.filter((row) => row.rackId === rack.id);
                    const rackRows = allRackRows.filter((row) => !filteredRoomIds || filteredRoomIds.rows.has(row.id));
                    const rackCrates = allCrates.filter((crate) =>
                      Boolean(crate.rowId && allRackRows.some((row) => row.id === crate.rowId))
                    );
                    const rackTrays = allTrays.filter((tray) => tray.crateId && rackCrates.some((crate) => crate.id === tray.crateId));
                    const rackQuantity = rackTrays.reduce((total, tray) => total + (tray.quantity || 0), 0);
                    const occupiedRows = allRackRows.filter((row) => rackCrates.some((crate) => crate.rowId === row.id)).length;
                    const rackProducts = Array.from(new Set(rackTrays.map((tray) => binderById.get(tray.binderId)?.productName).filter(Boolean)));
                    return (
                      <section key={rack.id} className="rounded-lg border border-outline-variant/60 p-3">
                        <div className="flex flex-wrap justify-between gap-2">
                          <h3 className="font-semibold text-on-surface">{rack.code}</h3>
                          <span className="font-mono text-xs text-on-surface-variant">{rack.barcode}</span>
                        </div>
                        <BarcodeLabel value={rack.barcode} />
                        <p className="mt-2 text-xs text-on-surface-variant">
                          In {room.name} · {occupiedRows}/{allRackRows.length} rows with crates · {rackCrates.length} crates · {rackTrays.length} trays · Total product quantity {rackQuantity}
                          {rackProducts.length ? ` · Products: ${rackProducts.join(", ")}` : ""}
                        </p>
                        <div className="mt-3 grid gap-3 lg:grid-cols-2">
                          {rackRows.map((row) => {
                            const rowCrates = allCrates.filter((crate) => crate.rowId === row.id && (!filteredRoomIds || filteredRoomIds.crates.has(crate.id)));
                            const rowTrays = allTrays.filter((tray) =>
                              rowCrates.some((crate) => crate.id === tray.crateId) &&
                              (!filteredRoomIds || filteredRoomIds.trays.has(tray.id))
                            );
                            const rowQuantity = rowTrays.reduce((total, tray) => total + (tray.quantity || 0), 0);
                            const rowProducts = Array.from(new Set(rowTrays.map((tray) => binderById.get(tray.binderId)?.productName).filter(Boolean)));
                            return (
                              <div key={row.id} className="rounded-lg bg-surface-container-low p-3">
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <h4 className="text-sm font-semibold text-on-surface">Row {row.rowNumber}</h4>
                                  <span className="font-mono text-xs text-on-surface-variant">{row.barcode}</span>
                                </div>
                                <BarcodeLabel value={row.barcode} />
                                <p className="mt-2 text-xs text-on-surface-variant">
                                  {rowCrates.length} crates · {rowTrays.length} trays · Product quantity {rowQuantity}
                                  {rowProducts.length ? ` · Products: ${rowProducts.join(", ")}` : ""}
                                </p>
                                {rowCrates.length === 0 && <p className="mt-2 text-xs text-on-surface-variant">Empty row</p>}
                                <div className="mt-2 space-y-2">
                                  {rowCrates.map((crate) => {
                                    const crateTrays = allTrays.filter((tray) => tray.crateId === crate.id && (!filteredRoomIds || filteredRoomIds.trays.has(tray.id)));
                                    return (
                                      <div key={crate.id} className="rounded-md border border-outline-variant/60 bg-surface-container-lowest p-3">
                                        <div className="flex flex-wrap justify-between gap-1">
                                          <strong className="text-sm text-on-surface">{crate.code}</strong>
                                          <span className="font-mono text-xs text-on-surface-variant">{crate.barcode}</span>
                                        </div>
                                        <BarcodeLabel value={crate.barcode} />
                                        <div className="mt-2 divide-y divide-outline-variant/40">
                                          {crateTrays.map((tray) => {
                                            const binder = binderById.get(tray.binderId);
                                            return (
                                              <div key={tray.id} className="py-2 text-xs">
                                                <div className="flex flex-wrap justify-between gap-1">
                                                  <strong className="text-on-surface">{binder?.productName || "Product"} · Tray {tray.trayNumber}</strong>
                                                  <span className="flex items-center gap-2 font-mono text-on-surface-variant">
                                                    {tray.barcode}
                                                    {canMove && (
                                                      <button type="button" onClick={() => openCrateEditor(crate, tray)}
                                                        className="rounded border border-outline-variant px-2 py-1 font-sans text-[11px] font-semibold text-error hover:bg-error-container/30">
                                                        Remove
                                                      </button>
                                                    )}
                                                  </span>
                                                </div>
                                                <p className="mt-1 text-on-surface-variant">
                                                  Lot {binder?.lotNo || "—"} · Batch {binder?.batchNo || "—"} · Quantity {tray.quantity ?? 0} · {tray.inspectionStatus || "UNINSPECTED"} · Created {tray.creationDate || tray.createdAt.slice(0, 10)} · Expires {tray.expirationDate || "not set"}
                                                </p>
                                              </div>
                                            );
                                          })}
                                          {!crateTrays.length && <p className="py-2 text-xs text-on-surface-variant">No trays assigned to this crate.</p>}
                                        </div>
                                        {canMove && (
                                          <button type="button" onClick={() => openCrateEditor(crate)}
                                            className="mt-2 min-h-9 rounded border border-primary/40 px-3 text-xs font-semibold text-primary hover:bg-primary-container/20">
                                            Add tray(s)
                                          </button>
                                        )}
                                        {canMove && (
                                          <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                                            <select aria-label={`Move ${crate.code} to row`} value={moveReasons[`target-${crate.id}`] || `row:${row.id}`}
                                              onChange={(event) => { setMoveReasons((current) => ({ ...current, [`target-${crate.id}`]: event.target.value })); }}
                                              className="min-h-9 rounded border border-outline-variant bg-surface px-2 text-xs text-on-surface">
                                              <optgroup label="Rack rows">
                                                {allRows.map((target) => {
                                                  const targetRack = hierarchy.racks.find((item) => item.id === target.rackId);
                                                  return <option key={target.id} value={`row:${target.id}`}>{targetRack?.code} · Row {target.rowNumber}</option>;
                                                })}
                                              </optgroup>
                                              <optgroup label="Locations">
                                                {allStorageLocations.map((target) => (
                                                  <option key={target.id} value={`location:${target.id}`}>{target.code} · {target.name}</option>
                                                ))}
                                              </optgroup>
                                            </select>
                                            <input aria-label={`Reason to move ${crate.code}`} minLength={5}
                                              value={moveReasons[crate.id] || ""}
                                              onChange={(event) => setMoveReasons((current) => ({ ...current, [crate.id]: event.target.value }))}
                                              placeholder="Movement reason (5+ chars)"
                                              className="min-h-9 rounded border border-outline-variant bg-surface px-2 text-xs text-on-surface" />
                                            <button type="button" disabled={busy || (moveReasons[crate.id] || "").trim().length < 5}
                                              onClick={() => void moveCrate(crate, moveReasons[`target-${crate.id}`] || `row:${row.id}`)}
                                              className="min-h-9 rounded bg-primary px-3 text-xs font-semibold text-on-primary disabled:opacity-50">Move crate</button>
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                  {looseCrates.length > 0 && (
                    <div className="rounded-lg border border-dashed border-outline-variant p-3">
                      <h3 className="text-sm font-semibold text-on-surface">Crates not on a rack row</h3>
                      {looseCrates.map((crate) => {
                        const crateTrays = allTrays.filter((tray) => tray.crateId === crate.id);
                        return (
                          <div key={crate.id} className="mt-2 rounded-md border border-outline-variant/60 bg-surface-container-lowest p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono text-xs text-on-surface-variant">{crate.code} · {crate.barcode}</span>
                              <BarcodeLabel value={crate.barcode} />
                            </div>
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              {crateTrays.map((tray) => (
                                <span key={tray.id} className="inline-flex items-center gap-2 rounded bg-surface-container-low px-2 py-1 font-mono text-xs">
                                  {tray.barcode}
                                  {canMove && <button type="button" onClick={() => openCrateEditor(crate, tray)} className="font-sans font-semibold text-error">Remove</button>}
                                </span>
                              ))}
                              {!crateTrays.length && <span className="text-xs text-on-surface-variant">No trays assigned.</span>}
                              {canMove && <button type="button" onClick={() => openCrateEditor(crate)} className="min-h-8 rounded border border-primary/40 px-2 text-xs font-semibold text-primary">Add tray(s)</button>}
                            </div>
                            {canMove && (
                              <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                                <select aria-label={`Move ${crate.code} to destination`}
                                  value={moveReasons[`target-${crate.id}`] || (crate.locationId ? `location:${crate.locationId}` : "")}
                                  onChange={(event) => setMoveReasons((current) => ({ ...current, [`target-${crate.id}`]: event.target.value }))}
                                  className="min-h-9 rounded border border-outline-variant bg-surface px-2 text-xs text-on-surface">
                                  <option value="">Select destination</option>
                                  <optgroup label="Rack rows">
                                    {allRows.map((target) => {
                                      const targetRack = hierarchy.racks.find((item) => item.id === target.rackId);
                                      return <option key={target.id} value={`row:${target.id}`}>{targetRack?.code} · Row {target.rowNumber}</option>;
                                    })}
                                  </optgroup>
                                  <optgroup label="Locations">
                                    {allStorageLocations.map((target) => <option key={target.id} value={`location:${target.id}`}>{target.code} · {target.name}</option>)}
                                  </optgroup>
                                </select>
                                <input aria-label={`Reason to move ${crate.code}`} minLength={5}
                                  value={moveReasons[crate.id] || ""}
                                  onChange={(event) => setMoveReasons((current) => ({ ...current, [crate.id]: event.target.value }))}
                                  placeholder="Movement reason (5+ chars)"
                                  className="min-h-9 rounded border border-outline-variant bg-surface px-2 text-xs text-on-surface" />
                                <button type="button" disabled={busy || !(moveReasons[`target-${crate.id}`] || (crate.locationId ? `location:${crate.locationId}` : "")) || (moveReasons[crate.id] || "").trim().length < 5}
                                  onClick={() => void moveCrate(crate, moveReasons[`target-${crate.id}`] || `location:${crate.locationId}`)}
                                  className="min-h-9 rounded bg-primary px-3 text-xs font-semibold text-on-primary disabled:opacity-50">Move crate</button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {canEditTray && <p className="text-xs text-on-surface-variant">Edit tray quantity, dates, inspection status, or crate assignment from the batch’s tray detail page.</p>}
                </div>
              </article>
            );
          })}
          {hierarchy && !hierarchy.coldRooms.length && <p className="rounded-lg bg-surface-container-low p-4 text-sm">No cold rooms are configured.</p>}
          {hierarchy && q && filteredRoomIds && !Object.values(filteredRoomIds).some((matches) => matches.size > 0) && <p className="rounded-lg bg-surface-container-low p-4 text-sm text-on-surface-variant">No storage hierarchy matches “{query}”.</p>}
        </section>
        {visibleUnplacedCrates.length > 0 && (
          <section className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4">
            <h2 className="font-semibold text-on-surface">Unplaced crates</h2>
            <p className="mt-1 text-xs text-on-surface-variant">These crates are not included in any room’s occupancy until a destination is assigned.</p>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {visibleUnplacedCrates.map((crate) => {
                const crateTrays = allTrays.filter((tray) => tray.crateId === crate.id);
                const destination = moveReasons[`target-${crate.id}`] || "";
                return (
                  <article key={crate.id} className="rounded-lg border border-outline-variant/60 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-sm text-on-surface">{crate.code}</strong>
                      <span className="font-mono text-xs text-on-surface-variant">{crate.barcode}</span>
                    </div>
                    <BarcodeLabel value={crate.barcode} />
                    <p className="mt-1 text-xs text-on-surface-variant">{crateTrays.length} trays · Product quantity {crateTrays.reduce((sum, tray) => sum + (tray.quantity || 0), 0)}</p>
                    <ul className="mt-2 space-y-1">
                      {crateTrays.map((tray) => (
                        <li key={tray.id} className="text-xs text-on-surface">
                          {binderById.get(tray.binderId)?.productName || "Product"} · Tray {tray.trayNumber} · Qty {tray.quantity ?? 0} · {tray.barcode}
                        </li>
                      ))}
                      {!crateTrays.length && <li className="text-xs text-on-surface-variant">No trays assigned.</li>}
                    </ul>
                    {canMove && (
                      <>
                        <button type="button" onClick={() => openCrateEditor(crate)}
                          className="mt-2 min-h-9 rounded border border-primary/40 px-3 text-xs font-semibold text-primary">Manage contents</button>
                        <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                          <select aria-label={`Place ${crate.code}`} value={destination}
                            onChange={(event) => setMoveReasons((current) => ({ ...current, [`target-${crate.id}`]: event.target.value }))}
                            className="min-h-9 rounded border border-outline-variant bg-surface px-2 text-xs text-on-surface">
                            <option value="">Select destination</option>
                            <optgroup label="Rack rows">
                              {allRows.map((row) => {
                                const rack = hierarchy?.racks.find((item) => item.id === row.rackId);
                                return <option key={row.id} value={`row:${row.id}`}>{rack?.code} · Row {row.rowNumber}</option>;
                              })}
                            </optgroup>
                            <optgroup label="Locations">
                              {allStorageLocations.map((location) => <option key={location.id} value={`location:${location.id}`}>{location.code} · {location.name}</option>)}
                            </optgroup>
                          </select>
                          <input aria-label={`Reason to place ${crate.code}`} minLength={5}
                            value={moveReasons[crate.id] || ""}
                            onChange={(event) => setMoveReasons((current) => ({ ...current, [crate.id]: event.target.value }))}
                            placeholder="Movement reason (5+ chars)"
                            className="min-h-9 rounded border border-outline-variant bg-surface px-2 text-xs text-on-surface" />
                          <button type="button" disabled={busy || !destination || (moveReasons[crate.id] || "").trim().length < 5}
                            onClick={() => void moveCrate(crate, destination)}
                            className="min-h-9 rounded bg-primary px-3 text-xs font-semibold text-on-primary disabled:opacity-50">Place crate</button>
                        </div>
                      </>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        )}
        {areas.filter((area) =>
          !filteredRoomIds || filteredRoomIds.areas.has(area.id) ||
          allCrates.some((crate) => crate.locationId === area.id && filteredRoomIds.crates.has(crate.id))
        ).map((area) => {
          const areaCrates = allCrates.filter((crate) =>
            !crate.rowId && crate.locationId === area.id &&
            (!filteredRoomIds || filteredRoomIds.crates.has(crate.id))
          );
          if (!areaCrates.length) return null;
          const areaTrays = allTrays.filter((tray) => tray.crateId && areaCrates.some((crate) => crate.id === tray.crateId));
          const areaQuantity = areaTrays.reduce((total, tray) => total + (tray.quantity || 0), 0);
          return (
            <section key={area.id} className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4">
              <h2 className="font-semibold text-on-surface">{area.name} · Crates in this location</h2>
              <p className="mt-1 font-mono text-xs text-on-surface-variant">{area.code}</p>
              <p className="mt-1 text-xs text-on-surface-variant">
                {areaCrates.length} crates · {areaTrays.length} trays · Total product quantity {areaQuantity}
              </p>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                {areaCrates.map((crate) => {
                  const crateTrays = allTrays.filter((tray) => tray.crateId === crate.id);
                  return (
                    <article key={crate.id} className="rounded-lg border border-outline-variant/60 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-sm text-on-surface">{crate.code}</strong>
                        <span className="font-mono text-xs text-on-surface-variant">{crate.barcode}</span>
                      </div>
                      <BarcodeLabel value={crate.barcode} />
                      <p className="mt-1 text-xs text-on-surface-variant">Location: {area.name}</p>
                      <ul className="mt-2 space-y-1">
                        {crateTrays.map((tray) => (
                          <li key={tray.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-on-surface">
                              {binderById.get(tray.binderId)?.productName || "Product"} · Tray {tray.trayNumber} · Qty {tray.quantity ?? 0}
                              <span className="ml-2 font-mono text-on-surface-variant">{tray.barcode}</span>
                            </span>
                            {canMove && <button type="button" onClick={() => openCrateEditor(crate, tray)} className="font-semibold text-error">Remove</button>}
                          </li>
                        ))}
                        {!crateTrays.length && <li className="text-xs text-on-surface-variant">No trays assigned.</li>}
                      </ul>
                      {canMove && (
                        <>
                          <button type="button" onClick={() => openCrateEditor(crate)} className="mt-2 min-h-9 rounded border border-primary/40 px-3 text-xs font-semibold text-primary">Add tray(s)</button>
                          <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                            <select aria-label={`Move ${crate.code} to destination`}
                              value={moveReasons[`target-${crate.id}`] || `location:${area.id}`}
                              onChange={(event) => setMoveReasons((current) => ({ ...current, [`target-${crate.id}`]: event.target.value }))}
                              className="min-h-9 rounded border border-outline-variant bg-surface px-2 text-xs text-on-surface">
                              <optgroup label="Rack rows">
                                {allRows.map((target) => {
                                  const targetRack = hierarchy?.racks.find((item) => item.id === target.rackId);
                                  return <option key={target.id} value={`row:${target.id}`}>{targetRack?.code} · Row {target.rowNumber}</option>;
                                })}
                              </optgroup>
                              <optgroup label="Locations">
                                {allStorageLocations.map((target) => <option key={target.id} value={`location:${target.id}`}>{target.code} · {target.name}</option>)}
                              </optgroup>
                            </select>
                            <input aria-label={`Reason to move ${crate.code}`} minLength={5}
                              value={moveReasons[crate.id] || ""}
                              onChange={(event) => setMoveReasons((current) => ({ ...current, [crate.id]: event.target.value }))}
                              placeholder="Movement reason (5+ chars)"
                              className="min-h-9 rounded border border-outline-variant bg-surface px-2 text-xs text-on-surface" />
                            <button type="button" disabled={busy || (moveReasons[crate.id] || "").trim().length < 5}
                              onClick={() => void moveCrate(crate, moveReasons[`target-${crate.id}`] || `location:${area.id}`)}
                              className="min-h-9 rounded bg-primary px-3 text-xs font-semibold text-on-primary disabled:opacity-50">Move crate</button>
                          </div>
                        </>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })}
        {hierarchy && (() => {
          const uncratedTrays = hierarchy.trays.filter((tray) =>
            !tray.crateId &&
            (!filteredRoomIds || filteredRoomIds.trays.has(tray.id)) &&
            (!q || filteredRoomIds?.trays.has(tray.id))
          );
          return uncratedTrays.length ? (
            <section className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4">
              <h2 className="font-semibold text-on-surface">Uncrated trays / product matches</h2>
              <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {uncratedTrays.map((tray) => {
                  const binder = binderById.get(tray.binderId);
                  return <article key={tray.id} className="rounded-lg bg-surface-container-low p-3 text-sm">
                    <p className="font-semibold text-on-surface">{binder?.productName || "Product"} · Tray {tray.trayNumber}</p>
                    <p className="mt-1 font-mono text-xs text-on-surface-variant">{tray.barcode}</p>
                    <p className="mt-1 text-xs text-on-surface-variant">Lot {binder?.lotNo || "—"} · Batch {binder?.batchNo || "—"} · Quantity {tray.quantity ?? 0} · {tray.inspectionStatus || "UNINSPECTED"} · Created {tray.creationDate || tray.createdAt.slice(0, 10)} · Expires {tray.expirationDate || "not set"}</p>
                  </article>;
                })}
              </div>
            </section>
          ) : null;
        })()}
        {crateEditor && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation">
            <section role="dialog" aria-modal="true" aria-labelledby="crate-editor-title"
              className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-surface-container-lowest p-5 shadow-xl">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id="crate-editor-title" className="text-lg font-semibold text-on-surface">Manage {crateEditor.code}</h2>
                  <p className="mt-1 text-sm text-on-surface-variant">
                    Scan one tray at a time; each accepted tray is added to this pending list. Submit once to apply all changes.
                  </p>
                </div>
                <button type="button" onClick={() => setCrateEditor(null)} aria-label="Close crate contents dialog"
                  className="min-h-9 rounded border border-outline-variant px-3 text-sm font-semibold text-on-surface">Close</button>
              </div>
              <form onSubmit={addScannedTray} className="mt-4 flex flex-col gap-2 sm:flex-row">
                <label className="sr-only" htmlFor="crate-tray-scan">Scan tray barcode to add</label>
                <input id="crate-tray-scan" autoFocus autoComplete="off" value={trayScan}
                  onChange={(event) => setTrayScan(event.target.value)}
                  placeholder="Scan tray barcode, then add another or submit"
                  className={`${fieldClass} flex-1 font-mono`} />
                <button type="submit" disabled={crateModalBusy}
                  className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary disabled:opacity-50">
                  Add scanned tray
                </button>
              </form>
              {crateModalError && <p role="alert" className="mt-3 rounded-lg bg-error-container/40 p-3 text-sm text-on-error-container">{crateModalError}</p>}

              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <div className="rounded-lg border border-outline-variant/50 p-3">
                  <h3 className="text-sm font-semibold text-on-surface">Current trays · {hierarchy?.trays.filter((tray) => tray.crateId === crateEditor.id).length || 0}</h3>
                  <ul className="mt-2 max-h-56 space-y-2 overflow-y-auto">
                    {(hierarchy?.trays || []).filter((tray) => tray.crateId === crateEditor.id).map((tray) => {
                      const removing = pendingTrayRemovals.some((item) => item.id === tray.id);
                      return (
                        <li key={tray.id} className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono text-on-surface">{tray.barcode}</span>
                          <button type="button" onClick={() => setPendingTrayRemovals((current) =>
                            removing ? current.filter((item) => item.id !== tray.id) : [...current, tray]
                          )} className={`font-semibold ${removing ? "text-primary" : "text-error"}`}>
                            {removing ? "Keep in crate" : "Remove"}
                          </button>
                        </li>
                      );
                    })}
                    {!(hierarchy?.trays || []).some((tray) => tray.crateId === crateEditor.id) && (
                      <li className="text-xs text-on-surface-variant">No trays currently assigned.</li>
                    )}
                  </ul>
                </div>
                <div className="rounded-lg border border-outline-variant/50 p-3">
                  <h3 className="text-sm font-semibold text-on-surface">Pending additions · {pendingTrayAdds.length}</h3>
                  <ul className="mt-2 max-h-56 space-y-2 overflow-y-auto">
                    {pendingTrayAdds.map((tray) => (
                      <li key={tray.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono text-on-surface">{tray.barcode}</span>
                        <button type="button" onClick={() => setPendingTrayAdds((current) => current.filter((item) => item.id !== tray.id))}
                          className="font-semibold text-error">Remove from pending</button>
                      </li>
                    ))}
                    {!pendingTrayAdds.length && <li className="text-xs text-on-surface-variant">Scan a tray to add it.</li>}
                  </ul>
                </div>
              </div>

              <form onSubmit={saveCrateContents} className="mt-4 space-y-3">
                <label className="block text-xs font-semibold text-on-surface-variant">
                  Reason for crate contents change
                  <input required minLength={5} value={crateChangeReason}
                    onChange={(event) => setCrateChangeReason(event.target.value)}
                    placeholder="At least 5 characters"
                    className={fieldClass} />
                </label>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={() => setCrateEditor(null)}
                    className="min-h-10 rounded-lg border border-outline-variant px-4 text-sm font-semibold text-on-surface">Cancel</button>
                  <button type="submit" disabled={crateModalBusy || crateChangeReason.trim().length < 5 || (!pendingTrayAdds.length && !pendingTrayRemovals.length)}
                    className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary disabled:opacity-50">
                    {crateModalBusy ? "Saving…" : "Submit crate changes"}
                  </button>
                </div>
              </form>
            </section>
          </div>
        )}
      </div>
    </AppLayout>
  );
}
