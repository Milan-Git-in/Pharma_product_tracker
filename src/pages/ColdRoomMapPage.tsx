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

type DrillPath = {
  roomId?: string;
  rackId?: string;
  rowId?: string;
  crateId?: string;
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
  const [drill, setDrill] = useState<DrillPath>({});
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

  // When a search/scan produces matches, auto-drill to the deepest matching branch.
  useEffect(() => {
    if (!hierarchy || !filteredRoomIds) return;
    const anyMatch = Object.values(filteredRoomIds).some((set) => set.size > 0);
    if (!anyMatch) return;
    const roomId =
      hierarchy.coldRooms.find((room) => filteredRoomIds.rooms.has(room.id))?.id ??
      hierarchy.locations.find((loc) => loc.type === "AREA" && filteredRoomIds.areas.has(loc.id))?.id;
    if (!roomId) return;
    const roomRacks = hierarchy.racks.filter((rack) => rack.coldRoomId === roomId);
    const rackId = roomRacks.find((rack) => filteredRoomIds.racks.has(rack.id))?.id;
    const rackRows = rackId ? hierarchy.rows.filter((row) => row.rackId === rackId) : [];
    const rowId = rackRows.find((row) => filteredRoomIds.rows.has(row.id))?.id;
    const rowCrates = rowId ? hierarchy.crates.filter((crate) => crate.rowId === rowId) : [];
    const roomLoose = hierarchy.crates.filter((crate) => !crate.rowId && crate.locationId === roomId);
    const crateId =
      rowCrates.find((crate) => filteredRoomIds.crates.has(crate.id))?.id ??
      roomLoose.find((crate) => filteredRoomIds.crates.has(crate.id))?.id ??
      hierarchy.crates.find((crate) => filteredRoomIds.crates.has(crate.id))?.id;
    setDrill({ roomId, rackId, rowId, crateId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredRoomIds]);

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

  // ---- Derived collections -------------------------------------------------
  const coldRooms = useMemo(() => hierarchy?.coldRooms.filter((room) => room.active) || [], [hierarchy]);
  const allLocations = useMemo(() => hierarchy?.locations.filter((location) => location.active) || [], [hierarchy]);
  const areas = useMemo(() => allLocations.filter((location) => location.type === "AREA"), [allLocations]);
  const allRows = useMemo(() => hierarchy?.rows.filter((row) => row.active) || [], [hierarchy]);
  const allCrates = useMemo(() => hierarchy?.crates.filter((crate) => crate.active) || [], [hierarchy]);
  const allTrays = useMemo(() => hierarchy?.trays || [], [hierarchy]);

  const traysByCrate = useMemo(() => {
    const map = new Map<string, ProductTray[]>();
    for (const tray of allTrays) {
      if (!tray.crateId) continue;
      const list = map.get(tray.crateId) || [];
      list.push(tray);
      map.set(tray.crateId, list);
    }
    return map;
  }, [allTrays]);

  const cratesByRow = useMemo(() => {
    const map = new Map<string, StorageCrate[]>();
    for (const crate of allCrates) {
      if (!crate.rowId) continue;
      const list = map.get(crate.rowId) || [];
      list.push(crate);
      map.set(crate.rowId, list);
    }
    return map;
  }, [allCrates]);

  const cratesByLocation = useMemo(() => {
    const map = new Map<string, StorageCrate[]>();
    for (const crate of allCrates) {
      if (crate.rowId || !crate.locationId) continue;
      const list = map.get(crate.locationId) || [];
      list.push(crate);
      map.set(crate.locationId, list);
    }
    return map;
  }, [allCrates]);

  const rowsByRack = useMemo(() => {
    const map = new Map<string, RackRow[]>();
    for (const row of allRows) {
      const list = map.get(row.rackId) || [];
      list.push(row);
      map.set(row.rackId, list);
    }
    return map;
  }, [allRows]);

  const racksByRoom = useMemo(() => {
    const map = new Map<string, Rack[]>();
    for (const rack of (hierarchy?.racks || []).filter((item) => item.active)) {
      const list = map.get(rack.coldRoomId) || [];
      list.push(rack);
      map.set(rack.coldRoomId, list);
    }
    return map;
  }, [hierarchy]);

  const roomEntity = useMemo(() => {
    if (!drill.roomId || !hierarchy) return null;
    return (
      coldRooms.find((room) => room.id === drill.roomId) ||
      allLocations.find((location) => location.id === drill.roomId) ||
      null
    );
  }, [drill.roomId, hierarchy, coldRooms, allLocations]);

  const crateEntity = useMemo(
    () => (drill.crateId ? allCrates.find((crate) => crate.id === drill.crateId) || null : null),
    [drill.crateId, allCrates]
  );
  const rowEntity = useMemo(() => {
    const rowId = drill.rowId ?? crateEntity?.rowId;
    return rowId ? allRows.find((row) => row.id === rowId) || null : null;
  }, [drill.rowId, crateEntity, allRows]);
  const rackEntity = useMemo(() => {
    const rackId = drill.rackId ?? rowEntity?.rackId;
    return rackId ? hierarchy?.racks.find((rack) => rack.id === rackId) || null : null;
  }, [drill.rackId, rowEntity, hierarchy]);

  const unplacedCrates = allCrates.filter((crate) => !crate.rowId && !crate.locationId);
  const visibleUnplacedCrates = unplacedCrates.filter(
    (crate) => !filteredRoomIds || filteredRoomIds.crates.has(crate.id)
  );
  const uncratedTrays = useMemo(() => {
    if (!q) return [];
    return allTrays.filter(
      (tray) => !tray.crateId && (!filteredRoomIds || filteredRoomIds.trays.has(tray.id))
    );
  }, [allTrays, filteredRoomIds, q]);

  const qtyOf = (trays: ProductTray[]) => trays.reduce((total, tray) => total + (tray.quantity || 0), 0);
  const productsOf = (trays: ProductTray[]) =>
    Array.from(new Set(trays.map((tray) => binderById.get(tray.binderId)?.productName).filter(Boolean)));

  const destinationOptions = (crate: StorageCrate) => {
    const current = moveReasons[`target-${crate.id}`] ||
      (crate.rowId ? `row:${crate.rowId}` : crate.locationId ? `location:${crate.locationId}` : "");
    return { current };
  };

  const renderDestinationSelect = (crate: StorageCrate, currentValue: string) => (
    <select
      aria-label={`Move ${crate.code} to destination`}
      value={currentValue}
      onChange={(event) => setMoveReasons((state) => ({ ...state, [`target-${crate.id}`]: event.target.value }))}
      className="min-h-9 rounded border border-outline-variant bg-surface px-2 text-xs text-on-surface"
    >
      {!currentValue && <option value="">Select destination</option>}
      <optgroup label="Rack rows">
        {allRows.map((target) => {
          const targetRack = hierarchy?.racks.find((item) => item.id === target.rackId);
          return <option key={target.id} value={`row:${target.id}`}>{targetRack?.code} · Row {target.rowNumber}</option>;
        })}
      </optgroup>
      <optgroup label="Locations">
        {allLocations.map((target) => <option key={target.id} value={`location:${target.id}`}>{target.code} · {target.name}</option>)}
      </optgroup>
    </select>
  );

  const renderMoveControls = (crate: StorageCrate, fallbackDestination: string) => {
    if (!canMove) return null;
    const { current } = destinationOptions(crate);
    const effectiveDestination = current || fallbackDestination;
    return (
      <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        {renderDestinationSelect(crate, current || fallbackDestination)}
        <input
          aria-label={`Reason to move ${crate.code}`}
          minLength={5}
          value={moveReasons[crate.id] || ""}
          onChange={(event) => setMoveReasons((state) => ({ ...state, [crate.id]: event.target.value }))}
          placeholder="Movement reason (5+ chars)"
          className="min-h-9 rounded border border-outline-variant bg-surface px-2 text-xs text-on-surface"
        />
        <button
          type="button"
          disabled={busy || !effectiveDestination || (moveReasons[crate.id] || "").trim().length < 5}
          onClick={() => void moveCrate(crate, effectiveDestination)}
          className="min-h-9 rounded bg-primary px-3 text-xs font-semibold text-on-primary disabled:opacity-50"
        >
          Move crate
        </button>
      </div>
    );
  };

  // Breadcrumb trail for the drill-down
  const crumbs: Array<{ label: string; path: DrillPath }> = [{ label: "All storage", path: {} }];
  if (roomEntity) crumbs.push({ label: roomEntity.name, path: { roomId: roomEntity.id } });
  if (rackEntity) crumbs.push({ label: rackEntity.code, path: { roomId: drill.roomId, rackId: rackEntity.id } });
  if (rowEntity) crumbs.push({ label: `Row ${rowEntity.rowNumber}`, path: { roomId: drill.roomId, rackId: drill.rackId, rowId: rowEntity.id } });
  if (crateEntity) crumbs.push({ label: crateEntity.code, path: { roomId: drill.roomId, rackId: drill.rackId, rowId: drill.rowId, crateId: crateEntity.id } });

  const goTo = (path: DrillPath) => {
    setDrill(path);
    setError("");
  };

  const entityVisible = (kind: "rooms" | "racks" | "rows" | "crates" | "trays" | "areas", id: string) =>
    !filteredRoomIds || filteredRoomIds[kind].has(id);

  return (
    <AppLayout screenCode="S10">
      <div className="mx-auto max-w-7xl space-y-6 pb-10">
        <header>
          <p className="font-mono text-xs font-semibold text-primary">S10 · BARCODE STORAGE MAP</p>
          <h1 className="mt-1 text-2xl font-bold text-on-surface">{term("coldRoom")} inventory &amp; trace</h1>
          <p className="mt-2 text-sm text-on-surface-variant">
            Drill down {term("coldRoom")} → rack → row → crate → trays, or scan/search any level to jump straight to it.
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
            {q && <button type="button" onClick={() => { setQuery(""); setScanResult(null); setError(""); setDrill({}); }}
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
            ["Cold rooms", coldRooms.length],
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
                    <option value="">Select</option>{coldRooms.map((room) => <option key={room.id} value={room.id}>{room.code} · {room.name}</option>)}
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

        {/* Breadcrumb */}
        <nav ref={hierarchySectionRef} className="flex flex-wrap items-center gap-1.5 text-sm" aria-label="Storage hierarchy">
          {crumbs.map((crumb, index) => (
            <React.Fragment key={crumb.label + index}>
              {index > 0 && <span className="text-outline-variant">/</span>}
              {index === crumbs.length - 1 ? (
                <span className="font-semibold text-on-surface">{crumb.label}</span>
              ) : (
                <button type="button" onClick={() => goTo(crumb.path)}
                  className="rounded px-1.5 py-0.5 text-primary hover:bg-surface-container">{crumb.label}</button>
              )}
            </React.Fragment>
          ))}
        </nav>

        {/* ============ LEVEL: all storage ============ */}
        {!drill.roomId && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {coldRooms.filter((room) => entityVisible("rooms", room.id)).map((room) => {
                const roomRacks = racksByRoom.get(room.id) || [];
                const rowIds = roomRacks.flatMap((rack) => rowsByRack.get(rack.id) || []).map((row) => row.id);
                const roomCrates = allCrates.filter((crate) =>
                  (crate.rowId && rowIds.includes(crate.rowId)) || crate.locationId === room.id
                );
                const roomTrays = allTrays.filter((tray) =>
                  (tray.crateId && roomCrates.some((crate) => crate.id === tray.crateId)) ||
                  (!tray.crateId && tray.locationId === room.id)
                );
                const occupancy = calculateCrateOccupancy(roomCrates.length, room.peakCrateCount || 0);
                return (
                  <button key={room.id} type="button" onClick={() => goTo({ roomId: room.id })}
                    className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4 text-left shadow-sm transition hover:border-primary/50 hover:shadow">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h2 className="font-semibold text-on-surface">{room.name}</h2>
                        <p className="font-mono text-xs text-on-surface-variant">{room.code} · {room.barcode || room.code}</p>
                      </div>
                      <span className="material-symbols-outlined text-primary">chevron_right</span>
                    </div>
                    <p className="mt-2 text-xs text-on-surface-variant">
                      {roomRacks.length} racks · {roomCrates.length} crates · {roomTrays.length} trays
                    </p>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-container">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, occupancy.percent)}%` }} />
                    </div>
                    <p className="mt-1 text-[11px] text-on-surface-variant">
                      Occupancy {occupancy.currentCrates}/{occupancy.peakCrates} crates ({occupancy.percent}% of peak)
                    </p>
                  </button>
                );
              })}
            </div>
            {hierarchy && !coldRooms.length && <p className="rounded-lg bg-surface-container-low p-4 text-sm">No cold rooms are configured.</p>}
            {hierarchy && q && filteredRoomIds && !Object.values(filteredRoomIds).some((matches) => matches.size > 0) && (
              <p className="rounded-lg bg-surface-container-low p-4 text-sm text-on-surface-variant">No storage hierarchy matches “{query}”.</p>
            )}
          </div>
        )}

        {/* ============ LEVEL: room / area ============ */}
        {roomEntity && !rackEntity && !rowEntity && !crateEntity && (
          <section className="space-y-4">
            <div className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold text-on-surface">{roomEntity.name}</h2>
                  <p className="font-mono text-xs text-on-surface-variant">{roomEntity.code} · Room barcode {roomEntity.barcode || roomEntity.code}</p>
                  <BarcodeLabel value={roomEntity.barcode || roomEntity.code} />
                </div>
                {roomEntity.type !== "AREA" && (() => {
                  const roomRacks = racksByRoom.get(roomEntity.id) || [];
                  const rowIds = roomRacks.flatMap((rack) => rowsByRack.get(rack.id) || []).map((row) => row.id);
                  const roomCrates = allCrates.filter((crate) =>
                    (crate.rowId && rowIds.includes(crate.rowId)) || crate.locationId === roomEntity.id
                  );
                  const roomTrays = allTrays.filter((tray) =>
                    (tray.crateId && roomCrates.some((crate) => crate.id === tray.crateId)) ||
                    (!tray.crateId && tray.locationId === roomEntity.id)
                  );
                  const occupancy = calculateCrateOccupancy(roomCrates.length, roomEntity.peakCrateCount || 0);
                  return (
                    <span className="rounded-full bg-primary-container/40 px-3 py-1 text-xs font-semibold text-primary">
                      Occupancy {occupancy.currentCrates}/{occupancy.peakCrates} crates ({occupancy.percent}% of peak) · {roomRacks.length} racks · {roomTrays.length} trays · Quantity {qtyOf(roomTrays)}
                    </span>
                  );
                })()}
              </div>
            </div>

            {/* Racks in this room */}
            {(racksByRoom.get(roomEntity.id) || []).filter((rack) => entityVisible("racks", rack.id)).length > 0 && (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {(racksByRoom.get(roomEntity.id) || []).filter((rack) => entityVisible("racks", rack.id)).map((rack) => {
                  const rackRows = rowsByRack.get(rack.id) || [];
                  const rackCrates = allCrates.filter((crate) => crate.rowId && rackRows.some((row) => row.id === crate.rowId));
                  const rackTrays = allTrays.filter((tray) => tray.crateId && rackCrates.some((crate) => crate.id === tray.crateId));
                  const occupiedRows = rackRows.filter((row) => cratesByRow.get(row.id)?.length).length;
                  const products = productsOf(rackTrays);
                  return (
                    <button key={rack.id} type="button" onClick={() => goTo({ roomId: roomEntity.id, rackId: rack.id })}
                      className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4 text-left shadow-sm transition hover:border-primary/50 hover:shadow">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-semibold text-on-surface">{rack.code}</h3>
                          <p className="font-mono text-xs text-on-surface-variant">{rack.barcode}</p>
                        </div>
                        <span className="material-symbols-outlined text-primary">chevron_right</span>
                      </div>
                      <p className="mt-2 text-xs text-on-surface-variant">
                        {occupiedRows}/{rackRows.length} rows with crates · {rackCrates.length} crates · {rackTrays.length} trays · Qty {qtyOf(rackTrays)}
                      </p>
                      {products.length > 0 && (
                        <p className="mt-1 truncate text-[11px] text-on-surface-variant">{products.join(", ")}</p>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Crates directly in this room (loose, not on a rack row) */}
            {(() => {
              const loose = (cratesByLocation.get(roomEntity.id) || []).filter((crate) => entityVisible("crates", crate.id));
              if (!loose.length) return null;
              return (
                <div className="rounded-xl border border-dashed border-outline-variant/60 bg-surface-container-lowest p-4">
                  <h3 className="text-sm font-semibold text-on-surface">Crates in {roomEntity.name} (not on a rack row)</h3>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {loose.map((crate) => {
                      const trays = traysByCrate.get(crate.id) || [];
                      return (
                        <button key={crate.id} type="button" onClick={() => goTo({ roomId: roomEntity.id, crateId: crate.id })}
                          className="rounded-lg border border-outline-variant/60 bg-surface-container-low p-3 text-left transition hover:border-primary/50">
                          <div className="flex items-center justify-between gap-2">
                            <strong className="text-sm text-on-surface">{crate.code}</strong>
                            <span className="font-mono text-[11px] text-on-surface-variant">{crate.barcode}</span>
                          </div>
                          <p className="mt-1 text-xs text-on-surface-variant">{trays.length} trays · Qty {qtyOf(trays)}</p>
                          {productsOf(trays).length > 0 && (
                            <p className="mt-1 truncate text-[11px] text-on-surface-variant">{productsOf(trays).join(", ")}</p>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {roomEntity.type !== "AREA" && (racksByRoom.get(roomEntity.id) || []).length === 0 && !(cratesByLocation.get(roomEntity.id) || []).length && (
              <p className="rounded-lg bg-surface-container-low p-4 text-sm text-on-surface-variant">No racks or crates in this room yet.</p>
            )}
          </section>
        )}

        {/* ============ LEVEL: rack ============ */}
        {rackEntity && roomEntity && !rowEntity && !crateEntity && (
          <section className="space-y-4">
            <div className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold text-on-surface">{rackEntity.code}</h2>
                  <p className="font-mono text-xs text-on-surface-variant">{rackEntity.barcode} · in {roomEntity.name}</p>
                  <BarcodeLabel value={rackEntity.barcode} />
                </div>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {(rowsByRack.get(rackEntity.id) || [])
                .filter((row) => entityVisible("rows", row.id))
                .sort((a, b) => a.rowNumber - b.rowNumber)
                .map((row) => {
                  const rowCrates = cratesByRow.get(row.id) || [];
                  const rowTrays = allTrays.filter((tray) => tray.crateId && rowCrates.some((crate) => crate.id === tray.crateId));
                  const products = productsOf(rowTrays);
                  return (
                    <button key={row.id} type="button" onClick={() => goTo({ roomId: roomEntity.id, rackId: rackEntity.id, rowId: row.id })}
                      className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4 text-left shadow-sm transition hover:border-primary/50 hover:shadow">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-semibold text-on-surface">Row {row.rowNumber}</h3>
                          <p className="font-mono text-xs text-on-surface-variant">{row.barcode}</p>
                        </div>
                        <span className="material-symbols-outlined text-primary">chevron_right</span>
                      </div>
                      <p className="mt-2 text-xs text-on-surface-variant">
                        {rowCrates.length} crates · {rowTrays.length} trays · Qty {qtyOf(rowTrays)}
                      </p>
                      {rowCrates.length === 0 ? (
                        <p className="mt-1 text-[11px] text-outline">Empty row</p>
                      ) : products.length > 0 ? (
                        <p className="mt-1 truncate text-[11px] text-on-surface-variant">{products.join(", ")}</p>
                      ) : null}
                    </button>
                  );
                })}
            </div>
          </section>
        )}

        {/* ============ LEVEL: row ============ */}
        {rowEntity && rackEntity && roomEntity && !crateEntity && (
          <section className="space-y-4">
            <div className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold text-on-surface">Row {rowEntity.rowNumber} · {rackEntity.code}</h2>
                  <p className="font-mono text-xs text-on-surface-variant">{rowEntity.barcode}</p>
                  <BarcodeLabel value={rowEntity.barcode} />
                </div>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(cratesByRow.get(rowEntity.id) || [])
                .filter((crate) => entityVisible("crates", crate.id))
                .map((crate) => {
                  const trays = traysByCrate.get(crate.id) || [];
                  return (
                    <button key={crate.id} type="button" onClick={() => goTo({ roomId: roomEntity.id, rackId: rackEntity.id, rowId: rowEntity.id, crateId: crate.id })}
                      className="rounded-lg border border-outline-variant/60 bg-surface-container-lowest p-3 text-left transition hover:border-primary/50 hover:shadow-sm">
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-sm text-on-surface">{crate.code}</strong>
                        <span className="font-mono text-[11px] text-on-surface-variant">{crate.barcode}</span>
                      </div>
                      <p className="mt-1 text-xs text-on-surface-variant">{trays.length} trays · Qty {qtyOf(trays)}</p>
                      {productsOf(trays).length > 0 && (
                        <p className="mt-1 truncate text-[11px] text-on-surface-variant">{productsOf(trays).join(", ")}</p>
                      )}
                    </button>
                  );
                })}
            </div>
            {!(cratesByRow.get(rowEntity.id) || []).filter((crate) => entityVisible("crates", crate.id)).length && (
              <p className="rounded-lg bg-surface-container-low p-4 text-sm text-on-surface-variant">No crates on this row.</p>
            )}
          </section>
        )}

        {/* ============ LEVEL: crate (trays + actions) ============ */}
        {crateEntity && (
          <section className="space-y-4">
            <div className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold text-on-surface">{crateEntity.code}</h2>
                  <p className="font-mono text-xs text-on-surface-variant">
                    {crateEntity.barcode}
                    {crateEntity.rowId && rowEntity && rackEntity ? ` · ${roomEntity?.name} / ${rackEntity.code} / Row ${rowEntity.rowNumber}` : crateEntity.locationId ? ` · ${allLocations.find((l) => l.id === crateEntity.locationId)?.name || "Location"}` : " · Unplaced"}
                  </p>
                  <BarcodeLabel value={crateEntity.barcode} />
                </div>
                {canMove && (
                  <button type="button" onClick={() => openCrateEditor(crateEntity)}
                    className="min-h-9 rounded border border-primary/40 px-3 text-xs font-semibold text-primary hover:bg-primary-container/20">
                    Manage tray contents
                  </button>
                )}
              </div>
            </div>

            {renderMoveControls(crateEntity, crateEntity.rowId ? `row:${crateEntity.rowId}` : crateEntity.locationId ? `location:${crateEntity.locationId}` : "")}

            <div className="overflow-hidden rounded-xl border border-outline-variant/50 bg-surface-container-lowest shadow-sm">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-outline-variant/40 bg-surface-container-low text-[11px] uppercase tracking-wide text-on-surface-variant">
                    <th className="px-4 py-2.5">Product</th>
                    <th className="px-4 py-2.5">Tray</th>
                    <th className="px-4 py-2.5">Lot / Batch</th>
                    <th className="px-4 py-2.5">Qty</th>
                    <th className="px-4 py-2.5">Inspection</th>
                    <th className="px-4 py-2.5">Dates</th>
                    <th className="px-4 py-2.5">Barcode</th>
                    {canMove && <th className="px-4 py-2.5 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/30">
                  {(traysByCrate.get(crateEntity.id) || [])
                    .filter((tray) => entityVisible("trays", tray.id))
                    .map((tray) => {
                      const binder = binderById.get(tray.binderId);
                      return (
                        <tr key={tray.id}>
                          <td className="px-4 py-3 font-medium text-on-surface">{binder?.productName || "Product"}{binder?.strength ? <span className="block text-xs font-normal text-on-surface-variant">{binder.strength}</span> : null}</td>
                          <td className="px-4 py-3 font-mono text-on-surface">#{tray.trayNumber}</td>
                          <td className="px-4 py-3 font-mono text-xs text-on-surface-variant">{binder?.lotNo || "—"} / {binder?.batchNo || "—"}</td>
                          <td className="px-4 py-3 font-mono">{tray.quantity ?? 0}</td>
                          <td className="px-4 py-3">
                            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${tray.inspectionStatus === "INSPECTED" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
                              {tray.inspectionStatus || "UNINSPECTED"}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-xs text-on-surface-variant">
                            {tray.creationDate || tray.createdAt.slice(0, 10)} → {tray.expirationDate || "—"}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-on-surface-variant">{tray.barcode}</td>
                          {canMove && (
                            <td className="px-4 py-3 text-right">
                              <button type="button" onClick={() => openCrateEditor(crateEntity, tray)}
                                className="rounded border border-outline-variant px-2 py-1 text-[11px] font-semibold text-error hover:bg-error-container/30">
                                Remove
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                </tbody>
              </table>
              {!(traysByCrate.get(crateEntity.id) || []).filter((tray) => entityVisible("trays", tray.id)).length && (
                <p className="p-4 text-sm text-on-surface-variant">No trays assigned to this crate.</p>
              )}
            </div>
            {canEditTray && <p className="text-xs text-on-surface-variant">Edit tray quantity, dates, inspection status, or crate assignment from the batch’s tray detail page.</p>}
          </section>
        )}

        {visibleUnplacedCrates.length > 0 && (
          <section className="rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-4">
            <h2 className="font-semibold text-on-surface">Unplaced crates</h2>
            <p className="mt-1 text-xs text-on-surface-variant">These crates are not included in any room’s occupancy until a destination is assigned.</p>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {visibleUnplacedCrates.map((crate) => {
                const trays = traysByCrate.get(crate.id) || [];
                return (
                  <article key={crate.id} className="rounded-lg border border-outline-variant/60 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-sm text-on-surface">{crate.code}</strong>
                      <span className="font-mono text-xs text-on-surface-variant">{crate.barcode}</span>
                    </div>
                    <BarcodeLabel value={crate.barcode} />
                    <p className="mt-1 text-xs text-on-surface-variant">{trays.length} trays · Product quantity {qtyOf(trays)}</p>
                    <ul className="mt-2 space-y-1">
                      {trays.map((tray) => (
                        <li key={tray.id} className="text-xs text-on-surface">
                          {binderById.get(tray.binderId)?.productName || "Product"} · Tray {tray.trayNumber} · Qty {tray.quantity ?? 0} · {tray.barcode}
                        </li>
                      ))}
                      {!trays.length && <li className="text-xs text-on-surface-variant">No trays assigned.</li>}
                    </ul>
                    {canMove && (
                      <>
                        <button type="button" onClick={() => openCrateEditor(crate)}
                          className="mt-2 min-h-9 rounded border border-primary/40 px-3 text-xs font-semibold text-primary">Manage contents</button>
                        {renderMoveControls(crate, "")}
                      </>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {uncratedTrays.length > 0 && (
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
        )}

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
                  <h3 className="text-sm font-semibold text-on-surface">Current trays · {(traysByCrate.get(crateEditor.id) || []).length}</h3>
                  <ul className="mt-2 max-h-56 space-y-2 overflow-y-auto">
                    {(traysByCrate.get(crateEditor.id) || []).map((tray) => {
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
                    {!(traysByCrate.get(crateEditor.id) || []).length && (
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
