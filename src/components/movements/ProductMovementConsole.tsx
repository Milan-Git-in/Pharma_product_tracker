"use client";

import React, { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import JsBarcode from "jsbarcode";
import { BrowserQRCodeReader, IScannerControls } from "@zxing/browser";
import { ChecksumException, FormatException, NotFoundException } from "@zxing/library";
import { Binder, Equipment, Location, MovementEvent, ProductTray, Rack, RackRow, StorageCrate, WorkflowStage } from "@/domain/types";
import { can } from "@/services/permission";
import { useSession } from "@/services/session";
import Modal from "@/components/ui/Modal";
import { bindersClient } from "@/services/binders-client";
import { mastersClient } from "@/services/masters-client";
import { fmtDateTime } from "@/services/format";
import RecordAuditDrawer from "@/components/audit/RecordAuditDrawer";

interface ProductTrace {
  binder: Binder;
  trays: ProductTray[];
  events: MovementEvent[];
  stages: WorkflowStage[];
  actors: Array<{ userId: string; fullName: string }>;
}

interface StorageTrace {
  locations: Location[];
  racks: Rack[];
  rows: RackRow[];
  crates: StorageCrate[];
  trays: ProductTray[];
  binders: Binder[];
}

interface StorageScanResult {
  entityType: "LOCATION" | "RACK" | "ROW";
  details: string;
  mapHref: string;
}

function Code128Preview({ value }: { value: string }) {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!svgRef.current) return;
    try {
      JsBarcode(svgRef.current, value, { format: "CODE128", displayValue: false, height: 44, margin: 4 });
    } catch (barcodeError) {
      console.error("Could not render tray Code 128 barcode:", barcodeError);
    }
  }, [value]);

  return <svg ref={svgRef} role="img" aria-label={`Code 128 barcode ${value}`} className="mx-auto mt-2 max-w-full" />;
}

function formatElapsed(milliseconds: number): string {
  const totalMinutes = Math.max(0, Math.floor(milliseconds / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function formatTimestamp(value: string): string {
  return fmtDateTime(value);
}

export default function ProductMovementConsole() {
  const { currentUser, currentRole } = useSession();
  const videoRef = useRef<HTMLVideoElement>(null);
  const scannerControlsRef = useRef<IScannerControls | null>(null);
  const crateVideoRef = useRef<HTMLVideoElement>(null);
  const crateScannerControlsRef = useRef<IScannerControls | null>(null);
  const [barcode, setBarcode] = useState("");
  const [trace, setTrace] = useState<ProductTrace | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [storageScanResult, setStorageScanResult] = useState<StorageScanResult | null>(null);
  const [scannedCrate, setScannedCrate] = useState<StorageCrate | null>(null);
  const [crateEditor, setCrateEditor] = useState<StorageCrate | null>(null);
  const [trayScan, setTrayScan] = useState("");
  const [pendingTrayAdds, setPendingTrayAdds] = useState<Array<Pick<ProductTray, "id" | "barcode">>>([]);
  const [pendingTrayRemovals, setPendingTrayRemovals] = useState<ProductTray[]>([]);
  const [crateChangeReason, setCrateChangeReason] = useState("");
  const [crateModalError, setCrateModalError] = useState("");
  const [crateModalBusy, setCrateModalBusy] = useState(false);
  const [crateCameraStatus, setCrateCameraStatus] = useState<"idle" | "starting" | "scanning">("idle");
  const [crateCameraError, setCrateCameraError] = useState("");
  const [crateNotice, setCrateNotice] = useState("");
  const [crateMoveOpen, setCrateMoveOpen] = useState(false);
  const [crateDestinationRowId, setCrateDestinationRowId] = useState("");
  const [crateMoveReason, setCrateMoveReason] = useState("");
  const [crateMoveError, setCrateMoveError] = useState("");
  const [crateMoveBusy, setCrateMoveBusy] = useState(false);
  const [selectedTrayId, setSelectedTrayId] = useState("");
  const [locations, setLocations] = useState<Location[]>([]);
  const [storageTrace, setStorageTrace] = useState<StorageTrace | null>(null);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [nextStageId, setNextStageId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [equipmentId, setEquipmentId] = useState("");
  const [rackId, setRackId] = useState("");
  const [remarks, setRemarks] = useState("");
  const [dilutionVialCount, setDilutionVialCount] = useState("");
  const [inspectedVialsReturning, setInspectedVialsReturning] = useState("");
  const [uninspectedVialsReturning, setUninspectedVialsReturning] = useState("");
  const [crateDetachmentConfirmOpen, setCrateDetachmentConfirmOpen] = useState(false);
  const [crateDetachmentConfirmError, setCrateDetachmentConfirmError] = useState("");
  const [error, setError] = useState("");
  const [cameraError, setCameraError] = useState("");
  const [cameraStatus, setCameraStatus] = useState<"idle" | "starting" | "scanning">("idle");
  const [busy, setBusy] = useState(false);
  const [clock, setClock] = useState(Date.now());

  const stageMap = useMemo(
    () => new Map(trace?.stages.map((stage) => [stage.id, stage.name]) || []),
    [trace?.stages]
  );
  const actorMap = useMemo(
    () => new Map(trace?.actors.map((actor) => [actor.userId, actor.fullName]) || []),
    [trace?.actors]
  );
  const equipmentMap = useMemo(
    () => new Map(equipment.map((item) => [item.id, item.code])),
    [equipment]
  );
  const rackMap = useMemo(
    () => new Map((storageTrace?.racks || []).map((item) => [item.id, item.code])),
    [storageTrace?.racks]
  );
  const equipmentOptions = useMemo(
    () => equipment.filter((item) => item.active && item.locationId === locationId),
    [equipment, locationId]
  );
  const rackOptions = useMemo(
    () => (storageTrace?.racks || []).filter(
      (item) => item.active && item.coldRoomId === locationId
    ),
    [locationId, storageTrace?.racks]
  );
  const selectedLocation = locations.find((item) => item.id === locationId);
  const isColdRoomDestination = selectedLocation?.code.toUpperCase().startsWith("CR-") ?? false;
  const lastColdRoomBoundary = trace?.events
    .filter((event) => event.trayId === selectedTrayId && (event.type === "UNLOAD" || event.type === "LOAD"))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  const isColdRoomReturn = isColdRoomDestination && lastColdRoomBoundary?.type === "UNLOAD";
  const selectedTray = trace?.trays.find((tray) => tray.id === selectedTrayId);
  const selectedCrate = selectedTray?.crateId
    ? storageTrace?.crates.find((crate) => crate.id === selectedTray.crateId)
    : undefined;
  const selectedCrateRow = selectedCrate?.rowId
    ? storageTrace?.rows.find((row) => row.id === selectedCrate.rowId)
    : undefined;
  const selectedCrateRack = selectedCrateRow
    ? storageTrace?.racks.find((rack) => rack.id === selectedCrateRow.rackId)
    : undefined;
  const selectedTrayRack = selectedCrateRack || (selectedTray?.rackId
    ? storageTrace?.racks.find((rack) => rack.id === selectedTray.rackId)
    : undefined);
  const selectedStorageLocation = selectedTray
    ? storageTrace?.locations.find((location) =>
        location.id === (selectedCrateRack?.coldRoomId || selectedCrate?.locationId || selectedTray.locationId)
      )
    : undefined;
  const searchedCrateRow = scannedCrate?.rowId
    ? storageTrace?.rows.find((row) => row.id === scannedCrate.rowId)
    : undefined;
  const searchedCrateRack = searchedCrateRow
    ? storageTrace?.racks.find((rack) => rack.id === searchedCrateRow.rackId)
    : undefined;
  const searchedCrateLocation = scannedCrate
    ? storageTrace?.locations.find((location) =>
        location.id === (searchedCrateRack?.coldRoomId || scannedCrate.locationId)
      )
    : undefined;
  const scannedCrateTrays = scannedCrate
    ? storageTrace?.trays.filter((tray) => tray.crateId === scannedCrate.id) || []
    : [];
  const scannedCrateProductQuantity = scannedCrateTrays.reduce((total, tray) => total + (tray.quantity || 0), 0);
  const crateRowOptions = useMemo(() => (storageTrace?.rows || []).flatMap((row) => {
    if (!row.active) return [];
    const rack = storageTrace?.racks.find((item) => item.id === row.rackId);
    const location = storageTrace?.locations.find((item) => item.id === rack?.coldRoomId);
    if (!rack?.active || !location?.active || location.type !== "COLD_ROOM") return [];
    return [{ row, rack, location }];
  }), [storageTrace]);
  const scannedCrateBinders = useMemo(
    () => new Map((storageTrace?.binders || []).map((binder) => [binder.id, binder])),
    [storageTrace?.binders]
  );
  const currentStage = selectedTray && trace
    ? trace.stages.find((stage) => stage.id === selectedTray.stageId)
    : undefined;
  const corridorStage = trace?.stages.find((stage) => stage.kind === "CORRIDOR");
  const configuredNextStages = (selectedTray ? currentStage?.nextStageIds || [] : [])
    .map((id) => trace?.stages.find((stage) => stage.id === id))
    .filter((stage): stage is WorkflowStage => Boolean(stage));
  const stageOptions = (() => {
    if (!selectedTray || !corridorStage) return configuredNextStages;
    if (currentStage?.kind === "CORRIDOR") {
      return (trace?.stages || []).filter((stage) => stage.id !== corridorStage.id);
    }
    return configuredNextStages.some((stage) => stage.id === corridorStage.id)
      ? configuredNextStages
      : [...configuredNextStages, corridorStage];
  })();
  const allowedNextStages = stageOptions
    .filter((stage) => currentRole === "ADMIN" || stage.allowedRoles.includes("INITIATOR"))
    .sort((a, b) => a.order - b.order);
  const canMove =
    !!currentUser &&
    (currentRole === "ADMIN" || currentRole === "INITIATOR") &&
    can(currentUser, "movement.perform");
  const canManageCrateContents =
    !!currentUser && can(currentUser, "movement.perform");
  const canIssueBarcode =
    !!currentUser && currentRole === "ADMIN" && can(currentUser, "barcode.manage");
  const canEditTrayDetails =
    !!currentUser && (can(currentUser, "binder.edit") || can(currentUser, "barcode.manage"));
  const canViewAudit = !!currentUser && can(currentUser, "audit.view");

  const lastStageEntry = trace?.events
    .filter((event) => event.trayId === selectedTrayId && event.type === "STAGE_ENTER" && event.stageId === selectedTray?.stageId)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  const currentStageStartedAt = lastStageEntry?.at || selectedTray?.updatedAt;
  const currentStageElapsed = currentStageStartedAt
    ? formatElapsed(clock - Date.parse(currentStageStartedAt))
    : "—";

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => () => {
    scannerControlsRef.current?.stop();
    const stream = videoRef.current?.srcObject as MediaStream | null;
    stream?.getTracks().forEach((track) => track.stop());
    crateScannerControlsRef.current?.stop();
    const crateStream = crateVideoRef.current?.srcObject as MediaStream | null;
    crateStream?.getTracks().forEach((track) => track.stop());
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([mastersClient.getStorageHierarchy(), bindersClient.getEquipment()])
      .then(([hierarchyResponse, equipmentResponse]) => {
        if (!active) return;
        if (!hierarchyResponse.ok || !hierarchyResponse.data) {
          setError(hierarchyResponse.error?.message || "Could not load movement locations.");
          return;
        }
        if (!equipmentResponse.ok || !equipmentResponse.data) {
          setError(equipmentResponse.error?.message || "Could not load movement equipment.");
          return;
        }
        setStorageTrace(hierarchyResponse.data);
        setLocations(hierarchyResponse.data.locations.filter((item) => item.active));
        setEquipment(equipmentResponse.data.filter((item) => item.active));
      })
      .catch((loadError: unknown) => {
        console.error("Could not load movement options:", loadError);
        if (active) setError("Could not load movement options. Please reload and try again.");
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!trace || !locationId) return;
    const location = locations.find((item) => item.id === locationId);
    if (location?.code.toUpperCase().startsWith("CR-")) {
      const currentRackId = selectedTray?.rackId || selectedCrateRack?.id || trace.binder.rackId;
      if (!rackOptions.some((item) => item.id === rackId)) {
        setRackId(rackOptions.find((item) => item.id === currentRackId)?.id || rackOptions[0]?.id || "");
      }
      if (equipmentId) setEquipmentId("");
    } else {
      if (rackId) setRackId("");
      const selectedEquipment = equipmentOptions.find((item) => item.id === equipmentId);
      if (!selectedEquipment) {
        setEquipmentId(equipmentOptions[0]?.id || "");
      }
    }
  }, [
    equipmentId,
    equipmentOptions,
    locationId,
    locations,
    rackId,
    rackOptions,
    selectedCrateRack?.id,
    selectedTray?.rackId,
    trace,
  ]);

  useEffect(() => {
    let active = true;
    const barcodeToRender = selectedTray?.barcode || scannedCrate?.barcode || trace?.binder.barcode;
    if (!barcodeToRender) {
      setQrDataUrl("");
      return;
    }

    QRCode.toDataURL(barcodeToRender, { width: 220, margin: 1 })
      .then((dataUrl) => {
        if (active) setQrDataUrl(dataUrl);
      })
      .catch((qrError: unknown) => {
        console.error("Failed to render product QR code:", qrError);
        if (active) setError("The product was found, but its QR label could not be rendered.");
      });

    return () => {
      active = false;
    };
  }, [scannedCrate?.barcode, selectedTray?.barcode, trace?.binder.barcode]);

  const loadTrace = async (binderId: string, trayId?: string) => {
    setScannedCrate(null);
    const response = await bindersClient.getBinderTrace(binderId);
    if (!response.ok || !response.data) {
      setTrace(null);
      setSelectedTrayId("");
      setError(response.error?.message || "Could not load product movement history.");
      return;
    }
    const traceData = response.data;
    const targetTray = trayId ? traceData.trays.find((item) => item.id === trayId) : undefined;
    if (trayId && !targetTray) {
      setTrace(null);
      setSelectedTrayId("");
      setError("The scanned tray is not registered to this batch.");
      return;
    }
    setTrace(traceData);
    setSelectedTrayId(targetTray?.id || "");
    const activeStage = traceData.stages.find((stage) => stage.id === (targetTray?.stageId || traceData.binder.stageId));
    const corridor = traceData.stages.find((stage) => stage.kind === "CORRIDOR");
    const isRoleAllowed = (stage: WorkflowStage | undefined) =>
      !!stage && stage.id !== corridor?.id && (currentRole === "ADMIN" || stage.allowedRoles.includes("INITIATOR"));
    const firstAllowedNext = activeStage?.kind === "CORRIDOR"
      ? traceData.stages.find(isRoleAllowed)
      : activeStage?.nextStageIds
          .map((id) => traceData.stages.find((stage) => stage.id === id))
          .find(isRoleAllowed);
    setNextStageId(firstAllowedNext?.id || "");
    const initialLocationId =
      targetTray?.locationId ||
      traceData.binder.locationId ||
      traceData.binder.coldRoomId ||
      traceData.binder.areaId ||
      locations[0]?.id ||
      "";
    setLocationId(initialLocationId);
    setRackId(targetTray?.rackId || traceData.binder.rackId || "");
    setEquipmentId(
      equipment.find((item) => item.id === (targetTray?.equipmentId || traceData.binder.equipmentId) && item.locationId === initialLocationId)?.id ||
      equipment.find((item) => item.active && item.locationId === initialLocationId)?.id ||
      ""
    );
    setRemarks("");
    setDilutionVialCount("");
    setInspectedVialsReturning("");
    setUninspectedVialsReturning("");
    setError("");
    const storageResponse = await mastersClient.getStorageHierarchy();
    if (storageResponse.ok && storageResponse.data) {
      setStorageTrace(storageResponse.data);
    } else {
      setStorageTrace(null);
      setError(storageResponse.error?.message || "Could not load the tray's crate and rack location.");
    }
  };

  const findProductByCode = async (scannedCode: string) => {
    if (!scannedCode) {
      setError("Scan or enter a tray, crate, rack, row, cold-room, or product barcode.");
      return;
    }

    setBusy(true);
    setError("");
    setStorageScanResult(null);
    setCrateNotice("");
    setScannedCrate(null);
    try {
      const response = await mastersClient.resolveBarcode(scannedCode);
      if (!response.ok || !response.data?.found) {
        setTrace(null);
        setScannedCrate(null);
        setSelectedTrayId("");
        setError(response.error?.message || `No product matches "${scannedCode}".`);
        return;
      }

      const resolution = response.data;
      if (resolution.entityType === "PALLET" || resolution.entityType === "CRATE") {
        const hierarchyResponse = await mastersClient.getStorageHierarchy();
        if (!hierarchyResponse.ok || !hierarchyResponse.data) {
          setTrace(null);
          setError(hierarchyResponse.error?.message || "Could not load crate contents.");
          return;
        }
        const crate = hierarchyResponse.data.crates.find(
          (item) => item.id === resolution.entity.id
        );
        if (!crate) {
          setTrace(null);
          setError("The scanned crate barcode is not linked to an active crate.");
          return;
        }
        setStorageTrace(hierarchyResponse.data);
        setScannedCrate(crate);
        setTrace(null);
        setSelectedTrayId("");
        return;
      } else if (resolution.entityType === "TRAY") {
        if (!resolution.entity.binderId) {
          setTrace(null);
          setError("The scanned barcode is not linked to a valid tray record.");
          return;
        }
        await loadTrace(resolution.entity.binderId, resolution.entity.id);
        return;
      } else if (resolution.entityType === "BINDER") {
        await loadTrace(resolution.entity.id);
        return;
      } else {
        const entity = resolution.entity;
        const storageCode = entity?.barcode || entity?.code || scannedCode;
        setTrace(null);
        setSelectedTrayId("");
        setStorageTrace(null);
        setStorageScanResult({
          entityType: resolution.entityType,
          details: resolution.details || storageCode,
          mapHref: `/cold-room-map?search=${encodeURIComponent(storageCode)}`,
        });
        return;
      }
    } catch (scanError) {
      console.error("Product scan failed:", scanError);
      setTrace(null);
      setSelectedTrayId("");
      setError("The scan could not be completed. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleScan = async (event: FormEvent) => {
    event.preventDefault();
    await findProductByCode(barcode.trim());
  };

  const openCrateEditor = () => {
    if (!scannedCrate) return;
    setCrateEditor(scannedCrate);
    setTrayScan("");
    setPendingTrayAdds([]);
    setPendingTrayRemovals([]);
    setCrateChangeReason("");
    setCrateModalError("");
    setCrateCameraError("");
    setCrateNotice("");
  };

  const stageTrayByCode = async (code: string): Promise<boolean> => {
    if (!crateEditor) return false;
    const value = code.trim();
    if (!value) {
      setCrateModalError("Scan or enter a tray QR/barcode first.");
      return false;
    }

    const response = await mastersClient.resolveBarcode(value);
    if (!response.ok || !response.data?.found) {
      setCrateModalError(response.error?.message || `No tray matches "${value}".`);
      return false;
    }
    if (response.data.entityType !== "TRAY") {
      setCrateModalError("That code is not an individual tray barcode.");
      return false;
    }

    if (!response.data.entity.barcode) {
      setCrateModalError("The tray record does not have a registered barcode.");
      return false;
    }
    const tray = {
      id: response.data.entity.id,
      barcode: response.data.entity.barcode,
    };
    const alreadyInThisCrate = storageTrace?.trays.some(
      (item) => item.id === tray.id && item.crateId === crateEditor.id
    );
    if (alreadyInThisCrate) {
      if (pendingTrayRemovals.some((item) => item.id === tray.id)) {
        setPendingTrayRemovals((current) => current.filter((item) => item.id !== tray.id));
        setCrateModalError("");
        return true;
      }
      setCrateModalError(`${tray.barcode} is already in ${crateEditor.code}.`);
      return false;
    }
    if (pendingTrayAdds.some((item) => item.id === tray.id)) {
      setCrateModalError(`${tray.barcode} is already in the pending list.`);
      return false;
    }

    setPendingTrayAdds((current) => [...current, tray]);
    setCrateModalError("");
    return true;
  };

  const addScannedTray = async (event: FormEvent) => {
    event.preventDefault();
    if (await stageTrayByCode(trayScan)) setTrayScan("");
  };

  const stopCrateCameraScan = () => {
    crateScannerControlsRef.current?.stop();
    crateScannerControlsRef.current = null;
    const stream = crateVideoRef.current?.srcObject as MediaStream | null;
    stream?.getTracks().forEach((track) => track.stop());
    if (crateVideoRef.current) crateVideoRef.current.srcObject = null;
    setCrateCameraStatus("idle");
  };

  const startCrateCameraScan = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCrateCameraError("Camera scanning requires camera access on HTTPS or localhost.");
      return;
    }
    if (!crateVideoRef.current) {
      setCrateCameraError("The tray camera preview is unavailable. Close and reopen the dialog.");
      return;
    }

    setCrateCameraError("");
    setCrateModalError("");
    setCrateCameraStatus("starting");
    let scanCompleted = false;
    try {
      const reader = new BrowserQRCodeReader();
      const controls = await reader.decodeFromVideoDevice(
        undefined,
        crateVideoRef.current,
        (result, scanError, callbackControls) => {
          if (result && !scanCompleted) {
            scanCompleted = true;
            callbackControls.stop();
            crateScannerControlsRef.current = null;
            setCrateCameraStatus("idle");
            const scannedCode = result.getText().trim();
            setTrayScan(scannedCode);
            void stageTrayByCode(scannedCode).then((staged) => {
              if (staged) setTrayScan("");
            });
            return;
          }

          const isExpectedDecodeMiss =
            scanError instanceof NotFoundException ||
            scanError instanceof ChecksumException ||
            scanError instanceof FormatException;
          if (scanError && !isExpectedDecodeMiss && !scanCompleted) {
            scanCompleted = true;
            console.error("Tray camera scanning stopped unexpectedly:", scanError);
            callbackControls.stop();
            crateScannerControlsRef.current = null;
            setCrateCameraStatus("idle");
            setCrateCameraError("Camera scanning stopped unexpectedly. Check the camera permission and try again.");
          }
        }
      );
      if (scanCompleted) controls.stop();
      else {
        crateScannerControlsRef.current = controls;
        setCrateCameraStatus("scanning");
      }
    } catch (cameraError) {
      console.error("Could not start tray QR scanner:", cameraError);
      stopCrateCameraScan();
      const detail = cameraError instanceof Error ? cameraError.message : "Camera access was denied or unavailable.";
      setCrateCameraError(`Could not start the camera: ${detail}`);
    }
  };

  const closeCrateEditor = () => {
    stopCrateCameraScan();
    setCrateEditor(null);
    setTrayScan("");
    setPendingTrayAdds([]);
    setPendingTrayRemovals([]);
    setCrateModalError("");
  };

  const saveCrateContents = async (event: FormEvent) => {
    event.preventDefault();
    if (!currentUser || !crateEditor || !canManageCrateContents) return;
    setCrateModalBusy(true);
    setCrateModalError("");
    try {
      const response = await bindersClient.updateStorageCrateContents(
        crateEditor.id,
        {
          addTrayIds: pendingTrayAdds.map((tray) => tray.id),
          removeTrayIds: pendingTrayRemovals.map((tray) => tray.id),
        },
        crateChangeReason
      );
      if (!response.ok || !response.data) {
        setCrateModalError(response.error?.message || "Could not update crate contents.");
        return;
      }

      stopCrateCameraScan();
      setCrateEditor(null);
      const hierarchyResponse = await mastersClient.getStorageHierarchy();
      if (!hierarchyResponse.ok || !hierarchyResponse.data) {
        setError(`Crate contents were saved, but the dashboard could not refresh: ${hierarchyResponse.error?.message || "reload the crate scan to see the latest contents."}`);
        return;
      }
      setStorageTrace(hierarchyResponse.data);
      const refreshedCrate = hierarchyResponse.data.crates.find((item) => item.id === crateEditor.id);
      if (refreshedCrate) setScannedCrate(refreshedCrate);
      setCrateNotice(`${crateEditor.code} updated: ${response.data.added.length} tray(s) added and ${response.data.removed.length} removed.`);
      setPendingTrayAdds([]);
      setPendingTrayRemovals([]);
      setCrateChangeReason("");
      setError("");
    } catch (updateError) {
      console.error("Crate contents update failed:", updateError);
      setCrateModalError("Could not save the crate contents. Please try again.");
    } finally {
      setCrateModalBusy(false);
    }
  };

  const openCrateMoveDialog = () => {
    if (!scannedCrate) return;
    setCrateDestinationRowId("");
    setCrateMoveReason("");
    setCrateMoveError("");
    setCrateMoveOpen(true);
  };

  const moveScannedCrate = async (event: FormEvent) => {
    event.preventDefault();
    if (!currentUser || !scannedCrate || !canManageCrateContents) return;
    if (!scannedCrateTrays.length) {
      setCrateMoveError("Add at least one tray to this pallet before placing it in a rack.");
      return;
    }
    if (!crateDestinationRowId) {
      setCrateMoveError("Select a rack row as the pallet destination.");
      return;
    }
    if (crateMoveReason.trim().length < 5) {
      setCrateMoveError("Enter a movement reason of at least 5 characters.");
      return;
    }

    setCrateMoveBusy(true);
    setCrateMoveError("");
    try {
      const response = await bindersClient.moveStorageCrate(
        scannedCrate.id,
        { rowId: crateDestinationRowId },
        crateMoveReason
      );
      if (!response.ok || !response.data) {
        setCrateMoveError(response.error?.message || "Could not move the pallet.");
        return;
      }

      const hierarchyResponse = await mastersClient.getStorageHierarchy();
      if (!hierarchyResponse.ok || !hierarchyResponse.data) {
        setCrateMoveOpen(false);
        setError(`Pallet moved, but the dashboard could not refresh: ${hierarchyResponse.error?.message || "rescan the pallet to see its new location."}`);
        return;
      }

      setStorageTrace(hierarchyResponse.data);
      setScannedCrate(response.data.crate);
      const destination = crateRowOptions.find((option) => option.row.id === crateDestinationRowId);
      setCrateNotice(`${scannedCrate.code} moved to ${destination?.location.name || "cold room"} / ${destination?.rack.code || "rack"} / Row ${destination?.row.rowNumber}. Contained trays were updated.`);
      setCrateMoveOpen(false);
      setCrateMoveReason("");
      setError("");
    } catch (moveError) {
      console.error("Pallet movement failed:", moveError);
      setCrateMoveError("The pallet could not be moved. Please try again.");
    } finally {
      setCrateMoveBusy(false);
    }
  };

  const stopCameraScan = () => {
    scannerControlsRef.current?.stop();
    scannerControlsRef.current = null;
    const stream = videoRef.current?.srcObject as MediaStream | null;
    stream?.getTracks().forEach((track) => track.stop());
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraStatus("idle");
  };

  const startCameraScan = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera scanning requires camera access on HTTPS or localhost. Use manual entry or a USB scanner instead.");
      return;
    }

    if (!videoRef.current) {
      setCameraError("The camera preview is unavailable. Reload the page and try again.");
      return;
    }

    setCameraError("");
    setError("");
    setCameraStatus("starting");
    let scanCompleted = false;

    try {
      const reader = new BrowserQRCodeReader();
      const controls = await reader.decodeFromVideoDevice(
        undefined,
        videoRef.current,
        (result, scanError, callbackControls) => {
          if (result && !scanCompleted) {
            scanCompleted = true;
            callbackControls.stop();
            scannerControlsRef.current = null;
            const scannedCode = result.getText().trim();
            setCameraStatus("idle");
            setBarcode(scannedCode);
            void findProductByCode(scannedCode);
            return;
          }

          const isExpectedDecodeMiss =
            scanError instanceof NotFoundException ||
            scanError instanceof ChecksumException ||
            scanError instanceof FormatException;
          if (scanError && !isExpectedDecodeMiss && !scanCompleted) {
            scanCompleted = true;
            console.error("Camera QR scanning stopped unexpectedly:", scanError);
            callbackControls.stop();
            scannerControlsRef.current = null;
            setCameraStatus("idle");
            setCameraError("Camera scanning stopped unexpectedly. Check the camera connection and browser permission, then try again.");
          }
        }
      );

      if (scanCompleted) {
        controls.stop();
      } else {
        scannerControlsRef.current = controls;
        setCameraStatus("scanning");
      }
    } catch (cameraStartError) {
      console.error("Could not start camera QR scanner:", cameraStartError);
      stopCameraScan();
      const detail = cameraStartError instanceof Error ? cameraStartError.message : "Camera access was denied or unavailable.";
      setCameraError(`Could not start the camera: ${detail}`);
    }
  };

  const performTrayPhaseMove = async (): Promise<boolean> => {
    if (!trace || !currentUser || !canMove) return false;
    if (!selectedTray) {
      setError("Scan an individual tray barcode before recording a movement.");
      return false;
    }
    if (!nextStageId) {
      setError("Select a valid next product phase.");
      return false;
    }
    if (!locationId || (isColdRoomDestination && !rackId)) {
      setError(isColdRoomDestination
        ? "Select the movement location and a rack in that cold room."
        : "Select a movement location.");
      return false;
    }
    let returnCounts: { dilutionVialCount?: number; inspectedVialCount: number; uninspectedVialCount: number } | null = null;
    if (isColdRoomReturn) {
      const inspectedRaw = inspectedVialsReturning.trim();
      const uninspectedRaw = uninspectedVialsReturning.trim();
      const inspected = inspectedRaw === "" ? NaN : Number(inspectedRaw);
      const uninspected = uninspectedRaw === "" ? NaN : Number(uninspectedRaw);
      const dilution = dilutionVialCount.trim() === "" ? undefined : Number(dilutionVialCount);
      if (
        !Number.isSafeInteger(inspected) || inspected < 0
        || !Number.isSafeInteger(uninspected) || uninspected < 0
        || (dilution !== undefined && (!Number.isSafeInteger(dilution) || dilution < 0))
      ) {
        setError("Enter whole-number vial counts for the cold-room return (inspected and uninspected returning are required).");
        return false;
      }
      returnCounts = {
        inspectedVialCount: inspected,
        uninspectedVialCount: uninspected,
        ...(dilution !== undefined ? { dilutionVialCount: dilution } : {}),
      };
    }

    setBusy(true);
    setError("");
    setCrateDetachmentConfirmError("");
    try {
      const response = await bindersClient.moveTray(
        selectedTray.id,
        {
          nextStageId,
          actingRole: currentRole === "ADMIN" ? "ADMIN" : "INITIATOR",
          expectedVersion: selectedTray.version,
          remarks,
          locationId,
          ...(isColdRoomDestination ? { rackId } : {}),
          ...(!isColdRoomDestination && equipmentId ? { equipmentId } : {}),
          ...(returnCounts ?? {}),
          ...(selectedTray.crateId ? { confirmedCrateId: selectedTray.crateId } : {}),
        },
      );
      if (!response.ok || !response.data) {
        const message = response.error?.message || "The product movement was not saved.";
        setError(message);
        setCrateDetachmentConfirmError(message);
        return false;
      }
      await loadTrace(trace.binder.id, selectedTray.id);
      setCrateDetachmentConfirmOpen(false);
      return true;
    } catch (moveError) {
      console.error("Product movement failed:", moveError);
      const message = "The movement could not be saved. Please try again.";
      setError(message);
      setCrateDetachmentConfirmError(message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleMove = async (event: FormEvent) => {
    event.preventDefault();
    if (!trace || !currentUser || !canMove) return;
    if (!selectedTray) {
      setError("Scan an individual tray barcode before recording a movement.");
      return;
    }
    if (!nextStageId) {
      setError("Select a valid next product phase.");
      return;
    }
    if (!locationId || (isColdRoomDestination && !rackId)) {
      setError(isColdRoomDestination
        ? "Select the movement location and a rack in that cold room."
        : "Select a movement location.");
      return;
    }

    if (selectedTray.crateId) {
      setCrateDetachmentConfirmError("");
      setCrateDetachmentConfirmOpen(true);
      return;
    }
    await performTrayPhaseMove();
  };

  const confirmCratedTrayPhaseMove = async () => {
    await performTrayPhaseMove();
  };

  const handleIssueBarcode = async () => {
    if (!trace || !currentUser || !canIssueBarcode) return;
    setBusy(true);
    setError("");
    try {
      const response = await bindersClient.issueBinderBarcode(
        trace.binder.id,
        "Issue product QR label for live movement tracking"
      );
      if (!response.ok || !response.data) {
        setError(response.error?.message || "Could not issue a QR label.");
        return;
      }
      setBarcode(response.data.binder.barcode || "");
      await loadTrace(response.data.binder.id, selectedTray?.id);
    } catch (issueError) {
      console.error("Product QR issuance failed:", issueError);
      setError("The QR label could not be issued. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const visibleEvents = [...(trace?.events || [])]
    .filter((event) => event.trayId === selectedTrayId)
    .reverse();

  return (
    <section className="mb-6 rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-on-surface">
            <span className="material-symbols-outlined text-primary">qr_code_scanner</span>
            Scan &amp; Track Product
          </h2>
          <p className="mt-1 text-sm text-on-surface-variant">
              Scan a tray or crate to view its contents, a product code for its batch trace, or a room, rack, or row to open its storage map.
          </p>
        </div>
        <span className="rounded-full bg-secondary-container/50 px-3 py-1 text-xs font-semibold text-on-secondary-container">
          Movement enabled for Admin and Initiator
        </span>
      </div>

      <form onSubmit={handleScan} className="flex flex-col gap-2 sm:flex-row">
        <input
          autoComplete="off"
          autoFocus
          value={barcode}
          aria-label="Product or storage QR/barcode"
          placeholder="Scan tray, pallet, rack, row, or room code (e.g. T-26-00001, RACK-Z1, ROOM-CCR-1)"
          onChange={(event) => {
            setBarcode(event.target.value);
            setStorageScanResult(null);
          }}
          className="min-h-12 flex-1 rounded-lg border border-outline-variant/60 bg-surface-container-low px-4 font-mono text-sm font-semibold text-on-surface focus:border-primary focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy}
          className="min-h-12 rounded-lg bg-primary-container px-5 font-semibold text-on-primary-container disabled:opacity-50"
        >
          {busy ? "Searching..." : "Find Code"}
        </button>
      </form>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={cameraStatus === "scanning" ? stopCameraScan : startCameraScan}
          disabled={busy || cameraStatus === "starting"}
          className="min-h-10 rounded-lg border border-primary/40 px-4 text-sm font-semibold text-primary hover:bg-surface-container-low disabled:opacity-50"
        >
          {cameraStatus === "starting" ? "Starting camera..." : cameraStatus === "scanning" ? "Stop camera" : "Scan with camera"}
        </button>
        <span className="text-xs text-on-surface-variant">
          Allow camera access, then hold the product QR code in view.
        </span>
      </div>

      <div className={cameraStatus === "idle" ? "hidden" : "mt-3 max-w-lg rounded-lg border border-outline-variant/50 p-2"}>
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          aria-label="Live camera preview for QR scanning"
          className="aspect-video w-full rounded-md bg-black object-contain"
        />
        {cameraStatus === "scanning" && (
          <p className="mt-2 text-center text-xs text-on-surface-variant">Point the camera at the QR code on your phone.</p>
        )}
      </div>

      {cameraError && (
        <p role="alert" className="mt-3 rounded-lg bg-error-container/40 p-3 text-sm text-on-error-container">
          {cameraError}
        </p>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-error-container/40 p-3 text-sm text-on-error-container">
          {error}
          {trace && !trace.binder.barcode && canIssueBarcode && (
            <button type="button" onClick={handleIssueBarcode} disabled={busy} className="ml-2 underline">
              Generate product QR label
            </button>
          )}
        </p>
      )}

      {storageScanResult && (
        <div role="status" className="mt-5 flex flex-col gap-3 rounded-lg border border-primary/20 bg-primary-container/20 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-primary">{storageScanResult.entityType} matched</p>
            <p className="mt-1 text-sm text-on-surface">{storageScanResult.details}</p>
          </div>
          <Link
            href={storageScanResult.mapHref}
            className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary"
          >
            View contents on Cold Room Map
          </Link>
        </div>
      )}

      {trace && (
        <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(240px,0.6fr)]">
          <div className="min-w-0">
            <div className="rounded-lg bg-surface-container-low p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-primary">Product batch found</p>
                  <h3 className="mt-1 text-lg font-bold text-on-surface">{trace.binder.productName}</h3>
                  <p className="mt-1 font-mono text-sm text-on-surface-variant">
                    Lot {trace.binder.lotNo} · Batch {trace.binder.batchNo}
                  </p>
                  {selectedTray && (
                    <p className="mt-1 font-mono text-xs font-semibold text-primary">
                      Tray {selectedTray.trayNumber} of {trace.trays.length} · {selectedTray.barcode}
                    </p>
                  )}
                  {selectedTray && canEditTrayDetails && (
                    <Link
                      href={`/binders/${trace.binder.id}?tray=${encodeURIComponent(selectedTray.id)}`}
                      className="mt-2 inline-flex min-h-9 items-center rounded-lg border border-primary px-3 text-xs font-semibold text-primary"
                    >
                      Edit tray quantity, dates &amp; inspection
                    </Link>
                  )}
                </div>
                <div className="flex flex-col items-end gap-2">
                  <span className="rounded-full bg-primary-container/20 px-3 py-1 text-sm font-semibold text-primary">
                    {selectedTray
                      ? currentStage?.name || selectedTray.stageId
                      : trace.binder.stageSummary || currentStage?.name || trace.binder.stageId}
                  </span>
                  {canViewAudit && (
                    <button
                      type="button"
                      onClick={() => setAuditOpen(true)}
                      className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-outline-variant px-3 text-xs font-semibold text-on-surface hover:bg-surface-container"
                    >
                      <span className="material-symbols-outlined text-[16px]">history</span>
                      Audit trail
                    </button>
                  )}
                </div>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <div className="rounded-md bg-surface-container-lowest p-3">
                  <span className="block text-xs text-on-surface-variant">Current phase duration</span>
                  <strong className="mt-1 block font-mono text-base text-on-surface">{currentStageElapsed}</strong>
                </div>
                <div className="rounded-md bg-surface-container-lowest p-3">
                  <span className="block text-xs text-on-surface-variant">Phase started</span>
                  <strong className="mt-1 block text-sm text-on-surface">
                    {currentStageStartedAt ? formatTimestamp(currentStageStartedAt) : "Not recorded"}
                  </strong>
                </div>
                <div className="rounded-md bg-surface-container-lowest p-3">
                  <span className="block text-xs text-on-surface-variant">Last updated</span>
                  <strong className="mt-1 block text-sm text-on-surface">{formatTimestamp(trace.binder.updatedAt)}</strong>
                </div>
                <div className="rounded-md bg-surface-container-lowest p-3 sm:col-span-3">
                  <span className="block text-xs text-on-surface-variant">Current custody · rack / equipment · crate · row · room</span>
                  <strong className="mt-1 block text-sm text-on-surface">
                    {selectedTray ? (
                      <>
                        {selectedStorageLocation?.name ||
                          locations.find((item) => item.id === selectedTray.locationId)?.name ||
                          "Not recorded"}
                        {" · "}
                        {selectedTrayRack?.code || equipmentMap.get(selectedTray.equipmentId || "") || "Not recorded"}
                      </>
                    ) : trace.trays.length > 0 ? (
                      "Scan a tray barcode to view its current custody."
                    ) : (
                      <>
                        {locations.find((item) => item.id === trace.binder.locationId)?.name || "Not recorded"}
                        {" · "}
                        {(trace.binder.rackId && rackMap.get(trace.binder.rackId)) ||
                          equipmentMap.get(trace.binder.equipmentId || "") ||
                          "Not recorded"}
                      </>
                    )}
                  </strong>
                  {selectedTray && (
                    <div className="mt-2 grid gap-1 text-xs text-on-surface-variant sm:grid-cols-2">
                      <p>Crate: {selectedCrate ? `${selectedCrate.code} · ${selectedCrate.barcode}` : "Not in a crate"}</p>
                      <p>
                        Rack / row: {selectedTrayRack
                          ? `${selectedTrayRack.code}${selectedCrateRow ? ` · Row ${selectedCrateRow.rowNumber}` : ""}`
                          : "Not on a rack"}
                      </p>
                      <p>
                        Room / location: {selectedStorageLocation?.name ||
                          locations.find((item) => item.id === selectedTray.locationId)?.name ||
                          "Not recorded"}
                      </p>
                      <p>
                        Quantity {selectedTray.quantity ?? 0} · {selectedTray.inspectionStatus || "UNINSPECTED"} ·
                        {" "}Created {selectedTray.creationDate || selectedTray.createdAt.slice(0, 10)} ·
                        {" "}Expires {selectedTray.expirationDate || "not set"}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-4 rounded-lg border border-outline-variant/40 p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h4 className="font-semibold text-on-surface">Tray movement history</h4>
                <span className="text-xs text-on-surface-variant">{visibleEvents.length} recorded events</span>
              </div>
              {!selectedTray ? (
                <p className="text-sm text-on-surface-variant">
                  Scan a tray barcode to view its timeline and record a movement. Batch and legacy unit codes identify the batch only.
                </p>
              ) : visibleEvents.length === 0 ? (
                <p className="text-sm text-on-surface-variant">No movement events have been recorded for this batch.</p>
              ) : (
                <ol className="space-y-3">
                  {visibleEvents.map((event) => {
                    const stageName = event.stageId ? stageMap.get(event.stageId) || event.stageId : "Product";
                    const elapsed = event.durationMs !== undefined
                      ? formatElapsed(event.durationMs)
                      : event.type === "STAGE_EXIT"
                        ? "Duration not available"
                        : "";
                    return (
                      <li key={event.id} className="border-l-2 border-primary/30 pl-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <strong className="text-sm text-on-surface">
                            {event.type === "STAGE_EXIT" && event.to
                              ? `${event.from || stageName} → ${event.to}`
                              : event.type === "STAGE_ENTER"
                                ? `Entered ${stageName}`
                                : event.type === "RECEIVED"
                                  ? `Received at ${stageName}`
                                  : `${event.type}: ${event.to || stageName}`}
                          </strong>
                          <time className="text-xs text-on-surface-variant">{formatTimestamp(event.at)}</time>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-on-surface-variant">
                          <span>Moved by {actorMap.get(event.by) || event.by}</span>
                          {elapsed && <span>Time in previous phase: {elapsed}</span>}
                          {(event.locationName || event.equipmentId || event.rackId) && (
                            <span>
                              Location / rack / equipment: {event.locationName || "Not recorded"}
                              {event.rackId
                                ? ` · ${rackMap.get(event.rackId) || event.rackId}`
                                : event.equipmentId
                                  ? ` · ${equipmentMap.get(event.equipmentId) || event.equipmentId}`
                                  : ""}
                            </span>
                          )}
                        </div>
                        {event.remarks && <p className="mt-1 text-xs text-on-surface-variant">{event.remarks}</p>}
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </div>

          <aside className="flex flex-col gap-4">
            <div className="rounded-lg border border-outline-variant/40 p-4 text-center">
              <h4 className="font-semibold text-on-surface">{selectedTray ? "Tray barcode" : "Batch identifier"}</h4>
              {(selectedTray?.barcode || trace.binder.barcode) ? (
                <>
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`QR code for ${selectedTray?.barcode || trace.binder.barcode}`}
                      className="mx-auto mt-2 h-48 w-48"
                    />
                  ) : (
                    <div className="mx-auto mt-2 flex h-48 w-48 items-center justify-center text-xs text-on-surface-variant">
                      Creating QR code...
                    </div>
                  )}
                  <Code128Preview value={selectedTray?.barcode || trace.binder.barcode || ""} />
                  <p className="font-mono text-sm font-bold text-on-surface">{selectedTray?.barcode || trace.binder.barcode}</p>
                  {qrDataUrl && (
                    <a
                      href={qrDataUrl}
                      download={`${selectedTray?.barcode || trace.binder.barcode}.png`}
                      className="mt-2 inline-flex min-h-10 items-center rounded bg-surface-container px-3 text-sm font-semibold text-primary"
                    >
                      Download QR image
                    </a>
                  )}
                </>
              ) : (
                <p className="mt-2 text-sm text-on-surface-variant">No batch identifier has been issued.</p>
              )}
              {!selectedTray && trace.trays.length > 0 && (
                <p className="mt-2 text-xs text-on-surface-variant">
                  Scan an individual tray label to enable movement tracking.
                </p>
              )}
              {trace.binder.barcode === undefined && canIssueBarcode && (
                <button
                  type="button"
                  onClick={handleIssueBarcode}
                  disabled={busy}
                  className="mt-3 min-h-10 rounded bg-primary px-3 text-sm font-semibold text-on-primary disabled:opacity-50"
                >
                  Generate product QR label
                </button>
              )}
            </div>

            <div className="rounded-lg border border-outline-variant/40 p-4">
              <h4 className="font-semibold text-on-surface">Move to next phase</h4>
              {canMove ? (
                !selectedTray ? (
                  <p className="mt-2 text-sm text-on-surface-variant">
                    Scan an individual tray barcode before recording a movement. Batch codes are view-only.
                  </p>
                ) : allowedNextStages.length > 0 ? (
                  <form onSubmit={handleMove} className="mt-3 flex flex-col gap-3">
                    <label className="text-xs font-semibold text-on-surface-variant">
                      Destination phase
                      <select
                        value={nextStageId || allowedNextStages[0].id}
                        onChange={(event) => setNextStageId(event.target.value)}
                        className="mt-1 min-h-10 w-full rounded border border-outline-variant/60 bg-surface-container-low px-2 text-sm text-on-surface"
                      >
                        {allowedNextStages.map((stage) => (
                          <option key={stage.id} value={stage.id}>{stage.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="text-xs font-semibold text-on-surface-variant">
                      Movement location
                      <select
                        value={locationId}
                        onChange={(event) => {
                          const nextLocationId = event.target.value;
                          const nextLocation = locations.find((item) => item.id === nextLocationId);
                          const nextIsColdRoom = nextLocation?.code.toUpperCase().startsWith("CR-") ?? false;
                          setLocationId(nextLocationId);
                          setRackId(nextIsColdRoom
                            ? storageTrace?.racks.find((item) =>
                                item.active && item.coldRoomId === nextLocationId
                              )?.id || ""
                            : "");
                          setEquipmentId(!nextIsColdRoom
                            ? equipment.find((item) => item.active && item.locationId === nextLocationId)?.id || ""
                            : "");
                        }}
                        required
                        className="mt-1 min-h-10 w-full rounded border border-outline-variant/60 bg-surface-container-low px-2 text-sm text-on-surface"
                      >
                        <option value="">Select a location</option>
                        {locations.map((location) => (
                          <option key={location.id} value={location.id}>{location.code} · {location.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="text-xs font-semibold text-on-surface-variant">
                      {isColdRoomDestination ? "Rack ID" : "Equipment ID (optional)"}
                      <select
                        value={isColdRoomDestination ? rackId : equipmentId}
                        onChange={(event) => {
                          if (isColdRoomDestination) setRackId(event.target.value);
                          else setEquipmentId(event.target.value);
                        }}
                        required={isColdRoomDestination}
                        disabled={isColdRoomDestination ? !rackOptions.length : !equipmentOptions.length}
                        className="mt-1 min-h-10 w-full rounded border border-outline-variant/60 bg-surface-container-low px-2 text-sm text-on-surface disabled:opacity-50"
                      >
                        <option value="">{isColdRoomDestination ? "Select a rack" : "None (optional)"}</option>
                        {isColdRoomDestination
                          ? rackOptions.map((item) => (
                              <option key={item.id} value={item.id}>{item.code} · ID {item.id}</option>
                            ))
                          : equipmentOptions.map((item) => (
                              <option key={item.id} value={item.id}>{item.code} · {item.name}</option>
                            ))}
                      </select>
                      {isColdRoomDestination && rackOptions.length === 0 && (
                        <span className="mt-1 block font-normal text-error">
                          No active rack is configured for this cold room.
                        </span>
                      )}
                    </label>
                    {isColdRoomReturn && (
                      <div className="rounded-md border border-outline-variant/50 bg-surface-container-low p-3">
                        <p className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
                          Cold-room return record
                        </p>
                        <p className="mt-1 text-[11px] text-on-surface-variant">
                          This tray is returning from outside the cold room. These counts are written to the inspection record.
                        </p>
                        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <label className="text-xs font-semibold text-on-surface-variant">
                            Inspected vials returning
                            <input
                              type="number"
                              min={0}
                              step={1}
                              required
                              value={inspectedVialsReturning}
                              onChange={(event) => setInspectedVialsReturning(event.target.value)}
                              className="mt-1 min-h-10 w-full rounded border border-outline-variant/60 bg-surface px-2 text-sm text-on-surface"
                            />
                          </label>
                          <label className="text-xs font-semibold text-on-surface-variant">
                            Uninspected vials returning
                            <input
                              type="number"
                              min={0}
                              step={1}
                              required
                              value={uninspectedVialsReturning}
                              onChange={(event) => setUninspectedVialsReturning(event.target.value)}
                              className="mt-1 min-h-10 w-full rounded border border-outline-variant/60 bg-surface px-2 text-sm text-on-surface"
                            />
                          </label>
                          <label className="text-xs font-semibold text-on-surface-variant">
                            Vials taken for dilution
                            <input
                              type="number"
                              min={0}
                              step={1}
                              value={dilutionVialCount}
                              onChange={(event) => setDilutionVialCount(event.target.value)}
                              placeholder="0"
                              className="mt-1 min-h-10 w-full rounded border border-outline-variant/60 bg-surface px-2 text-sm text-on-surface"
                            />
                          </label>
                        </div>
                        <p className="mt-1 text-[11px] text-on-surface-variant">
                          Dilution requires every vial in the tray to be inspected first.
                        </p>
                      </div>
                    )}
                    <label className="text-xs font-semibold text-on-surface-variant">
                      Movement remarks (required)
                      <textarea
                        value={remarks}
                        onChange={(event) => setRemarks(event.target.value)}
                        minLength={5}
                        required
                        rows={3}
                        placeholder="Describe the verified product handoff"
                        className="mt-1 w-full rounded border border-outline-variant/60 bg-surface-container-low p-2 text-sm text-on-surface"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={busy || remarks.trim().length < 5}
                      className="min-h-11 rounded-lg bg-primary px-4 font-semibold text-on-primary disabled:opacity-50"
                    >
                      {busy ? "Recording movement..." : selectedTray?.crateId ? "Review phase movement" : "Confirm phase movement"}
                    </button>
                  </form>
                ) : (
                  <p className="mt-2 text-sm text-on-surface-variant">This is the final configured phase; no further movement is available.</p>
                )
              ) : (
                <p className="mt-2 text-sm text-on-surface-variant">
                  {currentRole} can view the trace but cannot move products. Switch to an authorized Admin or Initiator account to record a movement.
                </p>
              )}
            </div>
          </aside>
        </div>
      )}
      {scannedCrate && storageTrace && (
        <section className="mt-5 rounded-lg border border-outline-variant/50 bg-surface-container-low p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-primary">Crate barcode found</p>
              <h3 className="mt-1 text-lg font-bold text-on-surface">{scannedCrate.code}</h3>
              <p className="mt-1 font-mono text-sm text-on-surface-variant">{scannedCrate.barcode}</p>
              <p className="mt-2 text-sm text-on-surface-variant">
                Location: {searchedCrateLocation?.name || "Unplaced"}
                {searchedCrateRack && searchedCrateRow
                  ? ` · Rack ${searchedCrateRack.code} · Row ${searchedCrateRow.rowNumber}`
                  : ""}
              </p>
            </div>
            {canManageCrateContents && (
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={openCrateEditor}
                  className="inline-flex min-h-10 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary">
                  Manage contents
                </button>
                <button type="button" onClick={openCrateMoveDialog}
                  className="inline-flex min-h-10 items-center rounded-lg border border-primary px-4 text-sm font-semibold text-primary">
                  Move pallet
                </button>
              </div>
            )}
          </div>
          {crateNotice && <p role="status" className="mt-3 rounded-lg bg-secondary-container/50 p-3 text-sm text-on-secondary-container">{crateNotice}</p>}
          {!canManageCrateContents && <p className="mt-3 text-xs text-on-surface-variant">You do not have permission to change crate contents.</p>}
          {qrDataUrl && <img src={qrDataUrl} alt={`QR code for ${scannedCrate.barcode}`} className="mt-3 h-28 w-28" />}
          <Code128Preview value={scannedCrate.barcode} />
          <div className="mt-4 overflow-x-auto rounded-lg border border-outline-variant/40 bg-surface-container-lowest">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="bg-surface-container-low text-xs uppercase tracking-wide text-on-surface-variant">
                <tr>
                  <th className="px-3 py-2">Tray barcode / ID</th>
                  <th className="px-3 py-2">Product / batch</th>
                  <th className="px-3 py-2">Quantity</th>
                  <th className="px-3 py-2">Inspection</th>
                  <th className="px-3 py-2">Location</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/30">
                {scannedCrateTrays.map((tray) => {
                  const binder = scannedCrateBinders.get(tray.binderId);
                  return (
                    <tr key={tray.id}>
                      <td className="px-3 py-2">
                        <p className="font-mono font-semibold text-primary">{tray.barcode}</p>
                        <p className="mt-1 text-[10px] text-on-surface-variant">{tray.id}</p>
                      </td>
                      <td className="px-3 py-2">{binder?.productName || "Product"} · Tray {tray.trayNumber}</td>
                      <td className="px-3 py-2">{tray.quantity ?? 0}</td>
                      <td className="px-3 py-2">{tray.inspectionStatus || "UNINSPECTED"}</td>
                      <td className="px-3 py-2">{searchedCrateLocation?.name || "Unplaced"}</td>
                    </tr>
                  );
                })}
                {!scannedCrateTrays.length && (
                  <tr><td colSpan={5} className="px-3 py-4 text-center text-sm text-on-surface-variant">No trays in this crate.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <Modal
        isOpen={crateDetachmentConfirmOpen}
        onClose={() => {
          if (!busy) {
            setCrateDetachmentConfirmOpen(false);
            setCrateDetachmentConfirmError("");
          }
        }}
        title="Confirm tray removal from pallet"
        subtitle="Review the storage change before the phase movement is recorded."
        maxWidth="md"
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-error/40 bg-error-container/30 p-4 text-sm text-on-error-container">
            <p className="font-semibold">This tray is currently inside pallet {selectedCrate?.code || selectedTray?.crateId || "unknown"}.</p>
            <p className="mt-2">
              Moving it from {currentStage?.name || "its current phase"} to {stageMap.get(nextStageId) || "the selected next phase"} will remove this tray from that pallet. Other trays in the pallet will remain there.
            </p>
            <p className="mt-2">
              After confirmation, the tray will be uncrated and its movement location will become {locations.find((item) => item.id === locationId)?.name || "the selected location"}.
            </p>
          </div>
          {crateDetachmentConfirmError && (
            <p role="alert" className="rounded-lg bg-error-container/40 p-3 text-sm text-on-error-container">{crateDetachmentConfirmError}</p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => {
              setCrateDetachmentConfirmOpen(false);
              setCrateDetachmentConfirmError("");
            }} className="min-h-10 rounded-lg border border-outline-variant px-4 text-sm font-semibold text-on-surface disabled:opacity-50">
              Cancel
            </button>
            <button type="button" disabled={busy} onClick={() => void confirmCratedTrayPhaseMove()}
              className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary disabled:opacity-50">
              {busy ? "Recording movement..." : "Confirm phase change & remove tray"}
            </button>
          </div>
        </div>
      </Modal>
      {crateEditor && (
        <Modal
          isOpen
          onClose={() => {
            if (!crateModalBusy) closeCrateEditor();
          }}
          title={`Manage ${crateEditor.code}`}
          subtitle="Scan trays one at a time; changes stay staged until you submit."
          maxWidth="2xl"
        >
          <div className="mb-4 grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-surface-container-low p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">Tray count</p>
              <p className="mt-1 text-xl font-bold text-on-surface">{scannedCrateTrays.length}</p>
            </div>
            <div className="rounded-lg bg-surface-container-low p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">Total product quantity</p>
              <p className="mt-1 text-xl font-bold text-on-surface">{scannedCrateProductQuantity}</p>
            </div>
          </div>
          <form onSubmit={addScannedTray} className="flex flex-col gap-2 sm:flex-row">
            <label className="sr-only" htmlFor="dashboard-crate-tray-scan">Scan tray QR or barcode</label>
            <input
              id="dashboard-crate-tray-scan"
              autoFocus
              autoComplete="off"
              value={trayScan}
              onChange={(event) => setTrayScan(event.target.value)}
              placeholder="Scan tray QR/barcode or enter its code"
              className="min-h-10 flex-1 rounded-lg border border-outline-variant bg-surface px-3 font-mono text-sm text-on-surface"
            />
            <button type="submit" disabled={crateModalBusy}
              className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary disabled:opacity-50">
              Add scanned tray
            </button>
          </form>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={crateCameraStatus === "scanning" ? stopCrateCameraScan : startCrateCameraScan}
              disabled={crateCameraStatus === "starting" || crateModalBusy}
              className="min-h-10 rounded-lg border border-primary/40 px-4 text-sm font-semibold text-primary disabled:opacity-50"
            >
              {crateCameraStatus === "starting" ? "Starting camera..." : crateCameraStatus === "scanning" ? "Stop camera" : "Scan tray QR with camera"}
            </button>
            <span className="text-xs text-on-surface-variant">Allow camera access, then hold the tray QR code in view.</span>
          </div>
          <div className={crateCameraStatus === "idle" ? "hidden" : "mt-3 max-w-lg rounded-lg border border-outline-variant/50 p-2"}>
            <video ref={crateVideoRef} autoPlay muted playsInline aria-label="Live camera preview for tray QR scanning"
              className="aspect-video w-full rounded-md bg-black object-contain" />
          </div>
          {crateCameraError && <p role="alert" className="mt-3 rounded-lg bg-error-container/40 p-3 text-sm text-on-error-container">{crateCameraError}</p>}
          {crateModalError && <p role="alert" className="mt-3 rounded-lg bg-error-container/40 p-3 text-sm text-on-error-container">{crateModalError}</p>}

          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-outline-variant/50 p-3">
              <h4 className="text-sm font-semibold text-on-surface">Current trays · {scannedCrateTrays.length}</h4>
              <ul className="mt-2 max-h-48 space-y-2 overflow-y-auto">
                {scannedCrateTrays.map((tray) => {
                  const removing = pendingTrayRemovals.some((item) => item.id === tray.id);
                  return (
                    <li key={tray.id} className="flex items-center justify-between gap-2 text-xs">
                      <span className={`font-mono ${removing ? "text-on-surface-variant line-through" : "text-on-surface"}`}>{tray.barcode}</span>
                      <button type="button" onClick={() => setPendingTrayRemovals((current) =>
                        removing ? current.filter((item) => item.id !== tray.id) : [...current, tray]
                      )} className={`font-semibold ${removing ? "text-primary" : "text-error"}`}>
                        {removing ? "Keep" : "Remove"}
                      </button>
                    </li>
                  );
                })}
                {!scannedCrateTrays.length && <li className="text-xs text-on-surface-variant">No trays currently assigned.</li>}
              </ul>
            </div>
            <div className="rounded-lg border border-outline-variant/50 p-3">
              <h4 className="text-sm font-semibold text-on-surface">Pending additions · {pendingTrayAdds.length}</h4>
              <ul className="mt-2 max-h-48 space-y-2 overflow-y-auto">
                {pendingTrayAdds.map((tray) => (
                  <li key={tray.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-on-surface">{tray.barcode}</span>
                    <button type="button" onClick={() => setPendingTrayAdds((current) => current.filter((item) => item.id !== tray.id))}
                      className="font-semibold text-error">Remove from pending</button>
                  </li>
                ))}
                {!pendingTrayAdds.length && <li className="text-xs text-on-surface-variant">Scan a tray QR/barcode to add it.</li>}
              </ul>
            </div>
          </div>

          <form onSubmit={saveCrateContents} className="mt-4 space-y-3">
            <label className="block text-xs font-semibold text-on-surface-variant">
              Reason for crate contents change
              <input required minLength={5} value={crateChangeReason}
                onChange={(event) => setCrateChangeReason(event.target.value)}
                placeholder="At least 5 characters"
                className="mt-1 min-h-10 w-full rounded-lg border border-outline-variant bg-surface px-3 text-sm text-on-surface" />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={closeCrateEditor} disabled={crateModalBusy}
                className="min-h-10 rounded-lg border border-outline-variant px-4 text-sm font-semibold text-on-surface disabled:opacity-50">Cancel</button>
              <button type="submit"
                disabled={crateModalBusy || crateChangeReason.trim().length < 5 || (!pendingTrayAdds.length && !pendingTrayRemovals.length)}
                className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary disabled:opacity-50">
                {crateModalBusy ? "Saving..." : "Submit crate changes"}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {crateMoveOpen && scannedCrate && (
        <Modal
          isOpen
          onClose={() => {
            if (!crateMoveBusy) setCrateMoveOpen(false);
          }}
          title={`Move ${scannedCrate.code}`}
          subtitle="Place this pallet in an active rack row."
          maxWidth="md"
        >
          <form onSubmit={moveScannedCrate} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg bg-surface-container-low p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">Trays inside</p>
                <p className="mt-1 text-lg font-bold text-on-surface">{scannedCrateTrays.length}</p>
              </div>
              <div className="rounded-lg bg-surface-container-low p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">Total product quantity</p>
                <p className="mt-1 text-lg font-bold text-on-surface">{scannedCrateProductQuantity}</p>
              </div>
            </div>
            {!scannedCrateTrays.length && (
              <p role="alert" className="rounded-lg bg-error-container/40 p-3 text-sm text-on-error-container">
                Add at least one tray to this pallet before placing it in a rack.
              </p>
            )}
            <label className="block text-xs font-semibold text-on-surface-variant">
              Cold room / rack / row
              <select
                required
                value={crateDestinationRowId}
                onChange={(event) => setCrateDestinationRowId(event.target.value)}
                className="mt-1 min-h-10 w-full rounded-lg border border-outline-variant bg-surface px-3 text-sm text-on-surface"
              >
                <option value="">Select a rack row</option>
                {crateRowOptions.map(({ row, rack, location }) => (
                  <option key={row.id} value={row.id}>{location.name} / {rack.code} / Row {row.rowNumber}</option>
                ))}
              </select>
            </label>
            {!crateRowOptions.length && <p className="text-xs text-error">No active rack rows are available. Create a rack and its rows first.</p>}
            <label className="block text-xs font-semibold text-on-surface-variant">
              Movement reason
              <textarea
                required
                minLength={5}
                rows={2}
                value={crateMoveReason}
                onChange={(event) => setCrateMoveReason(event.target.value)}
                placeholder="At least 5 characters"
                className="mt-1 w-full rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
              />
            </label>
            {crateMoveError && <p role="alert" className="rounded-lg bg-error-container/40 p-3 text-sm text-on-error-container">{crateMoveError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCrateMoveOpen(false)} disabled={crateMoveBusy}
                className="min-h-10 rounded-lg border border-outline-variant px-4 text-sm font-semibold text-on-surface disabled:opacity-50">
                Cancel
              </button>
              <button type="submit"
                disabled={crateMoveBusy || !scannedCrateTrays.length || !crateDestinationRowId || crateMoveReason.trim().length < 5}
                className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary disabled:opacity-50">
                {crateMoveBusy ? "Moving pallet..." : "Move into rack row"}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {trace && canViewAudit && (
        <RecordAuditDrawer
          isOpen={auditOpen}
          onClose={() => setAuditOpen(false)}
          entityId={trace.binder.id}
          entityType="BINDER"
          entityTitle={`${trace.binder.productName} · ${trace.binder.lotNo} · ${trace.binder.batchNo}`}
        />
      )}
    </section>
  );
}
