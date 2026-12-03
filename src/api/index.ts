/**
 * Legacy mock API for business modules that have not yet moved to PostgreSQL.
 * The server-backed auth and directory flows use their typed service clients instead.
 * Mock endpoints retain simulated latency and return the shared ApiResponse shape.
 */

import { Api } from "@/services/api";
import { Storage, EntityRepository } from "@/services/storage";
import { TimeService } from "@/services/time";
import { AuditService } from "@/services/audit";
import { can, rolesForUser } from "@/services/permission";
import { verifyPassword, hashPassword, generateSalt } from "@/services/crypto";
import {
  User,
  Group,
  Role,
  Binder,
  ProductTray,
  MovementEvent,
  AuditEntry,
  ApiResponse,
  Department,
  Location,
  Rack,
  RackRow,
  StorageCrate,
  ColdRoomDetails,
  Pallet,
  Equipment,
  NewBinderData,
  SecurityPolicy,
  WorkflowStage,
  HoldRule,
  SignRoute,
  BarcodeFormat,
} from "@/domain/types";
import {
  validateWorkflowStages,
  validateHoldRules,
  validateSignRoute,
} from "@/domain/workflow";
import { getAllTerms, setTerms, TermsDictionary } from "@/config/terms";
import { initializeSeedData, SEED_BARCODE_FORMATS, SEED_EQUIPMENT } from "@/config/seed";
import {
  formatBarcodeString,
  generateUniqueBarcodeBatch,
  MAX_TRAYS_PER_BATCH,
  previewNextBarcodes,
} from "@/domain/barcode";
import { calculateCrateOccupancy, getProductIdentityKey } from "@/domain/storage";
import { addTrayStageSummaries } from "@/domain/binder-summary";

// Entity Repositories
const userRepo = new EntityRepository<User>("users");
const groupRepo = new EntityRepository<Group>("groups");
const binderRepo = new EntityRepository<Binder>("binders");
const trayRepo = new EntityRepository<ProductTray>("product_trays");
const eventRepo = new EntityRepository<MovementEvent>("movement_events");
const deptRepo = new EntityRepository<Department>("departments");
const locRepo = new EntityRepository<Location>("locations");
const rackRepo = new EntityRepository<Rack>("racks");
const rackRowRepo = new EntityRepository<RackRow>("rack_rows");
const crateRepo = new EntityRepository<StorageCrate>("storage_crates");
const palletRepo = new EntityRepository<Pallet>("pallets");

function toSafeUser(user: User): User {
  return {
    ...user,
    passwordHash: "",
    salt: "",
    passwordHistory: [],
    passwordChangedAt: "",
  };
}

async function getEquipmentCatalog(): Promise<Equipment[]> {
  const equipment = await Storage.getItem<Equipment[]>("equipment", SEED_EQUIPMENT);
  return equipment || [];
}

function validDateOnly(value: string): boolean {
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(parsed) &&
    new Date(parsed).toISOString().slice(0, 10) === value;
}

function getCrateLocationId(crate: StorageCrate, rows: RackRow[], racks: Rack[]): string | undefined {
  const row = rows.find((item) => item.id === crate.rowId);
  const rack = racks.find((item) => item.id === row?.rackId);
  return rack?.coldRoomId || crate.locationId;
}

async function updateRoomCratePeaks(
  locations: Location[],
  cratesBefore: StorageCrate[],
  cratesAfter: StorageCrate[],
  racksBefore: Rack[],
  racksAfter: Rack[],
  rows: RackRow[],
  affectedRoomIds: Set<string>
): Promise<void> {
  if (!affectedRoomIds.size) return;
  let changed = false;
  const updatedLocations = locations.map((location) => {
    if (location.type !== "COLD_ROOM" || !affectedRoomIds.has(location.id)) return location;
    const beforeCount = cratesBefore.filter(
      (crate) => crate.active && getCrateLocationId(crate, rows, racksBefore) === location.id
    ).length;
    const afterCount = cratesAfter.filter(
      (crate) => crate.active && getCrateLocationId(crate, rows, racksAfter) === location.id
    ).length;
    const peakCrateCount = Math.max(location.peakCrateCount || 0, beforeCount, afterCount);
    if (peakCrateCount === location.peakCrateCount) return location;
    changed = true;
    return { ...location, peakCrateCount };
  });
  if (changed) await locRepo.saveAll(updatedLocations);
}

function buildColdRoomDetails(
  room: Location,
  racks: Rack[],
  rows: RackRow[],
  crates: StorageCrate[],
  trays: ProductTray[]
): ColdRoomDetails {
  const roomRacks = racks.filter((rack) => rack.active && rack.coldRoomId === room.id);
  const roomRows = rows.filter((row) => row.active && roomRacks.some((rack) => rack.id === row.rackId));
  const roomCrates = crates.filter(
    (crate) => crate.active && getCrateLocationId(crate, rows, racks) === room.id
  );
  const currentCrates = roomCrates.length;
  const occupancy = calculateCrateOccupancy(currentCrates, room.peakCrateCount || 0);
  const crateDetails = (crate: StorageCrate) => ({
    crate,
    trays: trays.filter((tray) => tray.crateId === crate.id),
  });

  return {
    ...room,
    occupancy,
    racks: roomRacks.map((rack) => ({
      rack,
      rows: roomRows.filter((row) => row.rackId === rack.id).map((row) => ({
        row,
        crates: roomCrates.filter((crate) => crate.rowId === row.id).map(crateDetails),
      })),
    })),
    looseCrates: roomCrates.filter((crate) => !crate.rowId).map(crateDetails),
  };
}

type BinderTraceData = {
  binder: Binder;
  trays: ProductTray[];
  events: MovementEvent[];
  stages: WorkflowStage[];
  actors: Array<{ userId: string; fullName: string }>;
};

function buildBinderTrace(
  binder: Binder,
  id: string,
  allTrays: ProductTray[],
  allEvents: MovementEvent[],
  stages: WorkflowStage[],
  users: User[],
): BinderTraceData {
  return {
    binder: addTrayStageSummaries([binder], allTrays, stages)[0],
    trays: allTrays
      .filter((tray) => tray.binderId === id)
      .sort((a, b) => a.trayNumber - b.trayNumber),
    events: allEvents
      .filter((event) => event.binderId === id)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
    stages: [...stages].sort((a, b) => a.order - b.order),
    actors: users.map(({ userId, fullName }) => ({ userId, fullName })),
  };
}

export const mockApi = {
  // --- Auth Endpoints ---
  async login(userId: string, password: string): Promise<ApiResponse<{ user: User }>> {
    return Api.call(async () => {
      const users = await userRepo.getAll();
      const user = users.find((u) => u.userId.toLowerCase() === userId.toLowerCase());

      if (!user) {
        throw { code: "AUTH_FAILED", message: "Invalid User ID or credentials." };
      }

      if (user.status === "LOCKED") {
        throw { code: "ACCOUNT_LOCKED", message: "Account is locked due to excessive failed attempts." };
      }
      if (user.status !== "ACTIVE") {
        throw { code: "ACCOUNT_INACTIVE", message: `Account is ${user.status.toLowerCase()}.` };
      }

      const isValid = await verifyPassword(password, user.passwordHash, user.salt);
      if (!isValid) {
        user.failedAttempts = (user.failedAttempts || 0) + 1;
        if (user.failedAttempts >= 5) {
          user.status = "LOCKED";
          await AuditService.appendEntry({
            userId: user.userId,
            fullName: user.fullName,
            action: "ACCOUNT_LOCKED",
            entityType: "USER",
            entityId: user.id,
            reason: "Exceeded maximum failed login attempts (5)",
          });
        }
        await userRepo.update(user.id, user);
        throw { code: "AUTH_FAILED", message: `Invalid credentials. (${user.failedAttempts} of 5 used)` };
      }

      const groups = await groupRepo.getAll();
      if (rolesForUser(user, groups).length === 0) {
        throw {
          code: "NO_ACTIVE_GROUP",
          message: "This account has no active access group. Contact an administrator.",
        };
      }

      // Successful login
      user.failedAttempts = 0;
      user.lastLoginAt = TimeService.now();
      await userRepo.update(user.id, user);

      await AuditService.appendEntry({
        userId: user.userId,
        fullName: user.fullName,
        action: "LOGIN",
        entityType: "SESSION",
        entityId: user.id,
        reason: "User authenticated successfully",
      });

      return { user };
    });
  },

  async logout(user: User): Promise<ApiResponse<{ loggedOut: boolean }>> {
    return Api.call(async () => {
      await AuditService.appendEntry({
        userId: user.userId,
        fullName: user.fullName,
        action: "LOGOUT",
        entityType: "SESSION",
        entityId: user.id,
        reason: "User logged out",
      });
      return { loggedOut: true };
    });
  },

  // --- System & Diagnostics Endpoints ---
  async getTime(): Promise<ApiResponse<{ iso: string; formatted: string; offsetMs: number }>> {
    return Api.call(async () => {
      return {
        iso: TimeService.now(),
        formatted: TimeService.nowDate().toLocaleString(),
        offsetMs: TimeService.getOffsetMs(),
      };
    });
  },

  async resetData(): Promise<ApiResponse<{ reset: boolean }>> {
    return Api.call(async () => {
      await initializeSeedData(true);
      return { reset: true };
    });
  },

  async setNetworkSimulation(active: boolean): Promise<ApiResponse<{ networkActive: boolean }>> {
    Api.setNetworkFailure(active);
    await AuditService.appendEntry({
      userId: "DEV_OPERATOR",
      fullName: "Developer Simulation",
      action: active ? "NETWORK_FAILURE_START" : "NETWORK_FAILURE_RECOVERED",
      entityType: "SYSTEM",
      entityId: "NETWORK",
      reason: active ? "Simulated network interruption" : "Simulated network restored",
    });
    return { ok: true, data: { networkActive: !active } };
  },

  // --- Terms Config ---
  async getTerms(): Promise<ApiResponse<TermsDictionary>> {
    return Api.call(async () => getAllTerms());
  },

  async updateTerms(newTerms: Partial<TermsDictionary>, actingUser: User, reason: string): Promise<ApiResponse<TermsDictionary>> {
    return Api.call(async () => {
      if (!can(actingUser, "workflow.configure")) {
        throw { code: "FORBIDDEN", message: "Insufficient permissions to update terminology." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory reason for change must be provided." };
      }
      setTerms(newTerms);
      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "TERMS_UPDATED",
        entityType: "CONFIG",
        entityId: "TERMS",
        reason,
        newValue: newTerms,
      });
      return getAllTerms();
    });
  },

  // --- Binders ---
  async getBinders(): Promise<ApiResponse<Binder[]>> {
    return Api.call(async () => {
      const [binders, trays, stages] = await Promise.all([
        binderRepo.getAll(),
        trayRepo.getAll(),
        Storage.getItem<WorkflowStage[]>("workflow_stages", []),
      ]);
      return addTrayStageSummaries(binders, trays, stages || []);
    });
  },

  async getBinderDetailBootstrap(preferredBinderId?: string): Promise<ApiResponse<{
    binders: Binder[];
    trace: BinderTraceData | null;
  }>> {
    return Api.call(async () => {
      const [allBinders, allTrays, configuredStages] = await Promise.all([
        binderRepo.getAll(),
        trayRepo.getAll(),
        Storage.getItem<WorkflowStage[]>("workflow_stages", []),
      ]);
      const stages = configuredStages || [];
      const binders = addTrayStageSummaries(allBinders, allTrays, stages);
      const selectedBinder = allBinders.find((binder) => binder.id === preferredBinderId) || allBinders[0];
      if (!selectedBinder) return { binders, trace: null };

      const [allEvents, users] = await Promise.all([
        eventRepo.getAll(),
        userRepo.getAll(),
      ]);
      return {
        binders,
        trace: buildBinderTrace(selectedBinder, selectedBinder.id, allTrays, allEvents, stages, users),
      };
    });
  },

  async getEquipment(): Promise<ApiResponse<Equipment[]>> {
    return Api.call(async () => getEquipmentCatalog());
  },

  async createBinder(
    payload: NewBinderData,
    actingUser: User
  ): Promise<ApiResponse<{ binder: Binder }>> {
    return Api.call(async () => {
      const groups = await groupRepo.getAll();
      const activeRoles = rolesForUser(actingUser, groups);
      if (
        actingUser.status !== "ACTIVE" ||
        !activeRoles.some((role) => role === "ADMIN" || role === "INITIATOR") ||
        !can(actingUser, "binder.create")
      ) {
        throw { code: "FORBIDDEN", message: "Only an authorized Admin or Initiator can create batches." };
      }

      const requiredFields: Array<[string, string]> = [
        ["productName", payload.productName],
        ["strength", payload.strength],
        ["productCode", payload.productCode],
        ["lotNo", payload.lotNo],
        ["batchNo", payload.batchNo],
        ["batchSize", payload.batchSize],
        ["departmentId", payload.departmentId],
        ["locationId", payload.locationId],
      ];
      const missingField = requiredFields.find(([, value]) => !value?.trim());
      if (missingField) {
        throw { code: "VALIDATION_ERROR", message: `${missingField[0]} is required.` };
      }
      if (!Number.isSafeInteger(payload.trayCount) || payload.trayCount < 1 || payload.trayCount > MAX_TRAYS_PER_BATCH) {
        throw {
          code: "INVALID_TRAY_COUNT",
          message: `Tray count must be a whole number between 1 and ${MAX_TRAYS_PER_BATCH}.`,
        };
      }
      if (!payload.remarks || payload.remarks.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Creation remarks must contain at least 5 characters." };
      }

      const requestedEquipmentId = payload.equipmentId?.trim();
      const [binders, storedTrays, departments, locations, equipment, racks, pallets, rows, crates, stages] = await Promise.all([
        binderRepo.getAll(),
        trayRepo.getAll(),
        deptRepo.getAll(),
        locRepo.getAll(),
        requestedEquipmentId ? getEquipmentCatalog() : Promise.resolve([] as Equipment[]),
        rackRepo.getAll(),
        palletRepo.getAll(),
        rackRowRepo.getAll(),
        crateRepo.getAll(),
        Storage.getItem<WorkflowStage[]>("workflow_stages", []),
      ]);
      const normalizedLot = payload.lotNo.trim().toLowerCase();
      const normalizedBatch = payload.batchNo.trim().toLowerCase();
      if (binders.some((binder) =>
        binder.lotNo.trim().toLowerCase() === normalizedLot ||
        binder.batchNo.trim().toLowerCase() === normalizedBatch
      )) {
        throw { code: "DUPLICATE_BATCH", message: "The lot number or batch number is already in use." };
      }

      const department = departments.find((item) => item.id === payload.departmentId && item.active);
      const location = locations.find((item) => item.id === payload.locationId && item.active);
      const selectedEquipment = requestedEquipmentId
        ? equipment.find((item) =>
            item.id === requestedEquipmentId &&
            item.active &&
            item.locationId === payload.locationId
          )
        : undefined;
      if (!department) throw { code: "INVALID_DEPARTMENT", message: "Select an active department." };
      if (!location) throw { code: "INVALID_LOCATION", message: "Select an active location." };
      if (requestedEquipmentId && !selectedEquipment) {
        throw { code: "INVALID_EQUIPMENT", message: "Select equipment assigned to the chosen location." };
      }
      const initialStage = (stages || [])
        .filter((stage) => stage.kind === "START")
        .sort((a, b) => a.order - b.order)[0];
      if (!initialStage) {
        throw { code: "WORKFLOW_NOT_CONFIGURED", message: "Configure a START stage before creating batches." };
      }

      const formats = (await Storage.getItem<BarcodeFormat[]>("barcode_formats", SEED_BARCODE_FORMATS)) || SEED_BARCODE_FORMATS;
      const format = formats.find((item) => item.entity === "BINDER") || SEED_BARCODE_FORMATS.find((item) => item.entity === "BINDER")!;
      const existingCodes = new Set(
        binders.flatMap((item) => [item.id, item.barcode, item.lotNo, item.batchNo, ...(item.unitBarcodes || [])]
          .filter((value): value is string => Boolean(value)))
      );
      storedTrays.forEach((tray) => existingCodes.add(tray.barcode));
      racks.forEach((rack) => {
        existingCodes.add(rack.id);
        existingCodes.add(rack.code);
        existingCodes.add(rack.barcode);
      });
      pallets.forEach((pallet) => {
        existingCodes.add(pallet.id);
        existingCodes.add(pallet.code);
        existingCodes.add(pallet.barcode);
      });
      rows.forEach((row) => {
        existingCodes.add(row.id);
        existingCodes.add(row.code);
        existingCodes.add(row.barcode);
      });
      crates.forEach((crate) => {
        existingCodes.add(crate.id);
        existingCodes.add(crate.code);
        existingCodes.add(crate.barcode);
      });
      locations.forEach((item) => {
        existingCodes.add(item.code);
        if (item.barcode) existingCodes.add(item.barcode);
      });
      const counters = (await Storage.getItem<Record<string, number>>("barcode_seq_counters", {
        RACK: 6,
        PALLET: 112,
        BINDER: 6,
      })) || { RACK: 6, PALLET: 112, BINDER: 6 };
      const at = TimeService.now();
      const id = `bnd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const generated = generateUniqueBarcodeBatch(
        format,
        1,
        (counters.BINDER || 0) + 1,
        existingCodes
      );
      const barcode = generated.barcodes[0];
      const binder: Binder = {
        id,
        productName: payload.productName.trim(),
        strength: payload.strength.trim(),
        productCode: payload.productCode.trim(),
        lotNo: payload.lotNo.trim(),
        batchNo: payload.batchNo.trim(),
        batchSize: payload.batchSize.trim(),
        trayCount: payload.trayCount,
        barcode,
        departmentId: department.id,
        receivedFromFillingAt: at,
        stageId: initialStage.id,
        locationId: location.id,
        ...(selectedEquipment ? { equipmentId: selectedEquipment.id } : {}),
        ...(location.type === "COLD_ROOM" ? { coldRoomId: location.id } : { areaId: location.id }),
        createdBy: actingUser.userId,
        createdAt: at,
        updatedAt: at,
        version: 1,
        locked: false,
      };
      const initialEvents: MovementEvent[] = [
        {
          id: `${id}-received`,
          binderId: id,
          type: "RECEIVED",
          stageId: initialStage.id,
          to: initialStage.name,
          locationId: location.id,
          locationName: location.name,
          ...(selectedEquipment ? { equipmentId: selectedEquipment.id } : {}),
          remarks: payload.remarks.trim(),
          at,
          by: actingUser.userId,
        },
        {
          id: `${id}-stage-enter`,
          binderId: id,
          type: "STAGE_ENTER",
          stageId: initialStage.id,
          to: initialStage.name,
          locationId: location.id,
          locationName: location.name,
          ...(selectedEquipment ? { equipmentId: selectedEquipment.id } : {}),
          remarks: payload.remarks.trim(),
          at,
          by: actingUser.userId,
        },
      ];
      const allEvents = await eventRepo.getAll();
      await binderRepo.add(binder);
      await eventRepo.saveAll([...allEvents, ...initialEvents]);
      counters.BINDER = generated.finalSeq - 1;
      await Storage.setItem("barcode_seq_counters", counters);
      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "BATCH_CREATED",
        entityType: "BINDER",
        entityId: id,
        newValue: {
          productName: binder.productName,
          productCode: binder.productCode,
          lotNo: binder.lotNo,
          batchNo: binder.batchNo,
          batchSize: binder.batchSize,
          trayCount: binder.trayCount,
          barcode,
          location: location.name,
          ...(selectedEquipment ? { equipment: selectedEquipment.code } : {}),
        },
        reason: payload.remarks.trim(),
      });

      return { binder };
    });
  },

  async getBinderById(id: string): Promise<ApiResponse<{ binder: Binder; events: MovementEvent[] }>> {
    return Api.call(async () => {
      const binder = await binderRepo.getById(id);
      if (!binder) throw { code: "NOT_FOUND", message: `Binder with ID ${id} not found.` };
      const allEvents = await eventRepo.getAll();
      const events = allEvents.filter((e) => e.binderId === id);
      return { binder, events };
    });
  },

  async getBinderTrace(id: string): Promise<ApiResponse<BinderTraceData>> {
    return Api.call(async () => {
      const binder = await binderRepo.getById(id);
      if (!binder) throw { code: "NOT_FOUND", message: `Binder with ID ${id} not found.` };

      const [allEvents, stages, users, allTrays] = await Promise.all([
        eventRepo.getAll(),
        Storage.getItem<WorkflowStage[]>("workflow_stages", []),
        userRepo.getAll(),
        trayRepo.getAll(),
      ]);

      return buildBinderTrace(binder, id, allTrays, allEvents, stages || [], users);
    });
  },

  async updateTrayStorage(
    id: string,
    updates: Pick<ProductTray, "quantity" | "creationDate" | "expirationDate" | "inspectionStatus" | "crateId">,
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ tray: ProductTray }>> {
    return Api.call(async () => {
      if (!can(actingUser, "binder.edit") && !can(actingUser, "barcode.manage")) {
        throw { code: "FORBIDDEN", message: "You do not have permission to update tray details." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "A reason of at least 5 characters is required." };
      }
      if (!Number.isSafeInteger(updates.quantity) || (updates.quantity ?? -1) < 0) {
        throw { code: "INVALID_QUANTITY", message: "Tray quantity must be a whole number greater than or equal to zero." };
      }
      if (!updates.creationDate || !validDateOnly(updates.creationDate)) {
        throw { code: "INVALID_DATE", message: "A valid tray creation date is required." };
      }
      if (updates.expirationDate && !validDateOnly(updates.expirationDate)) {
        throw { code: "INVALID_DATE", message: "Enter a valid expiration date." };
      }
      if (updates.expirationDate && updates.expirationDate < updates.creationDate) {
        throw { code: "INVALID_DATE", message: "Expiration date cannot be before the tray creation date." };
      }
      if (updates.inspectionStatus !== "INSPECTED" && updates.inspectionStatus !== "UNINSPECTED") {
        throw { code: "INVALID_INSPECTION_STATUS", message: "Select Inspected or Uninspected." };
      }
      const tray = await trayRepo.getById(id);
      if (!tray) throw { code: "NOT_FOUND", message: "Tray not found." };
      if (updates.crateId && updates.crateId !== tray.crateId) {
        const [crate, allTrays, binders] = await Promise.all([
          crateRepo.getById(updates.crateId),
          trayRepo.getAll(),
          binderRepo.getAll(),
        ]);
        if (!crate?.active) throw { code: "INVALID_CRATE", message: "Select an active crate." };
        const binderById = new Map(binders.map((item) => [item.id, item]));
        const crateTrays = allTrays.filter(
          (item) => item.crateId === updates.crateId && item.id !== tray.id
        );
        const candidateTrays = [...crateTrays, tray];
        const productKeys = candidateTrays.map((item) => getProductIdentityKey(binderById.get(item.binderId)));
        if (productKeys.some((key) => !key)) {
          throw { code: "TRAY_PRODUCT_NOT_FOUND", message: "A tray's product could not be verified; pallet contents were not changed." };
        }
        if (new Set(productKeys).size > 1) {
          throw { code: "MIXED_PRODUCT_CRATE", message: "A pallet can contain trays from only one product. Remove or move the other product's trays first." };
        }
      }
      const updatedTray = { ...tray, ...updates, updatedAt: TimeService.now(), version: tray.version + 1 };
      await trayRepo.update(id, updatedTray);
      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "TRAY_DETAILS_UPDATED",
        entityType: "TRAY",
        entityId: tray.id,
        oldValue: tray,
        newValue: updatedTray,
        reason: reason.trim(),
        product: (await binderRepo.getById(tray.binderId))?.productName,
      });
      return { tray: updatedTray };
    });
  },

  async getStorageHierarchy(): Promise<ApiResponse<{
    coldRooms: Location[];
    locations: Location[];
    racks: Rack[];
    rows: RackRow[];
    crates: StorageCrate[];
    trays: ProductTray[];
    binders: Binder[];
  }>> {
    return Api.call(async () => {
      const [locations, racks, rows, crates, trays, binders] = await Promise.all([
        locRepo.getAll(),
        rackRepo.getAll(),
        rackRowRepo.getAll(),
        crateRepo.getAll(),
        trayRepo.getAll(),
        binderRepo.getAll(),
      ]);
      return {
        coldRooms: locations.filter((location) => location.type === "COLD_ROOM"),
        locations,
        racks,
        rows,
        crates,
        trays,
        binders,
      };
    });
  },

  async createStorageRack(
    payload: { code: string; coldRoomId: string; rowCount: number },
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ rack: Rack; rows: RackRow[] }>> {
    return Api.call(async () => {
      if (!can(actingUser, "master.manage")) {
        throw { code: "FORBIDDEN", message: "master.manage permission is required to create racks." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "A reason of at least 5 characters is required." };
      }
      const code = payload.code.trim().toUpperCase();
      if (!code) throw { code: "VALIDATION_ERROR", message: "Rack code is required." };
      if (!Number.isSafeInteger(payload.rowCount) || payload.rowCount < 1 || payload.rowCount > 100) {
        throw { code: "INVALID_ROW_COUNT", message: "Rack row count must be between 1 and 100." };
      }
      const [coldRooms, racks, existingRows, crates, trays, binders, pallets] = await Promise.all([
        locRepo.getAll(),
        rackRepo.getAll(),
        rackRowRepo.getAll(),
        crateRepo.getAll(),
        trayRepo.getAll(),
        binderRepo.getAll(),
        palletRepo.getAll(),
      ]);
      const room = coldRooms.find((location) => location.id === payload.coldRoomId && location.type === "COLD_ROOM" && location.active);
      if (!room) throw { code: "INVALID_COLD_ROOM", message: "Select an active cold room." };
      if (racks.some((rack) => rack.code.toLowerCase() === code.toLowerCase())) {
        throw { code: "DUPLICATE_CODE", message: `Rack code ${code} already exists.` };
      }
      const rackId = `rack-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const rack: Rack = { id: rackId, code, barcode: `RACK-${code}`, coldRoomId: room.id, rowCount: payload.rowCount, active: true };
      const rowBarcodes = Array.from({ length: payload.rowCount }, (_, index) =>
        `ROW-${code}-ROW-${String(index + 1).padStart(2, "0")}`
      );
      const existingBarcodes = [
        ...racks.map((item) => item.barcode),
        ...existingRows.map((item) => item.barcode),
        ...crates.map((item) => item.barcode),
        ...trays.map((item) => item.barcode),
        ...binders.flatMap((item) => [item.barcode, ...(item.unitBarcodes || [])]),
        ...pallets.map((item) => item.barcode),
        ...coldRooms.flatMap((item) => [item.barcode, item.code]),
      ].filter((value): value is string => Boolean(value)).map((value) => value.toLowerCase());
      if ([rack.barcode, ...rowBarcodes].some((barcode) => existingBarcodes.includes(barcode.toLowerCase()))) {
        throw { code: "DUPLICATE_BARCODE", message: "Generated rack barcode is already in use." };
      }
      const rows: RackRow[] = Array.from({ length: payload.rowCount }, (_, index) => {
        const rowNumber = index + 1;
        const rowCode = `${code}-ROW-${String(rowNumber).padStart(2, "0")}`;
        return {
          id: `${rackId}-row-${rowNumber}`,
          rackId,
          rowNumber,
          code: rowCode,
          barcode: `ROW-${rowCode}`,
          active: true,
        };
      });
      await rackRepo.add(rack);
      await rackRowRepo.saveAll([...existingRows, ...rows]);
      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "STORAGE_RACK_CREATED",
        entityType: "RACK",
        entityId: rack.id,
        newValue: { rack, rows },
        reason: reason.trim(),
      });
      return { rack, rows };
    });
  },

  async createStorageCrate(
    payload: { code: string },
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ crate: StorageCrate }>> {
    return Api.call(async () => {
      if (!can(actingUser, "master.manage")) {
        throw { code: "FORBIDDEN", message: "master.manage is required to create crate barcodes." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "A reason of at least 5 characters is required." };
      }
      const code = payload.code.trim().toUpperCase();
      if (!code) throw { code: "VALIDATION_ERROR", message: "Crate code is required." };
      const [crates, racks, rows, trays, binders, pallets, locations] = await Promise.all([
        crateRepo.getAll(),
        rackRepo.getAll(),
        rackRowRepo.getAll(),
        trayRepo.getAll(),
        binderRepo.getAll(),
        palletRepo.getAll(),
        locRepo.getAll(),
      ]);
      if (crates.some((crate) => crate.code.toLowerCase() === code.toLowerCase())) {
        throw { code: "DUPLICATE_CODE", message: `Crate code ${code} already exists.` };
      }
      const crate: StorageCrate = {
        id: `crate-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        code,
        barcode: `CRATE-${code}`,
        active: true,
      };
      const existingBarcodes = [
        ...crates.map((item) => item.barcode),
        ...racks.map((item) => item.barcode),
        ...rows.map((item) => item.barcode),
        ...trays.map((item) => item.barcode),
        ...binders.flatMap((item) => [item.barcode, ...(item.unitBarcodes || [])]),
        ...pallets.map((item) => item.barcode),
        ...locations.flatMap((item) => [item.barcode, item.code]),
      ].filter((value): value is string => Boolean(value)).map((value) => value.toLowerCase());
      if (existingBarcodes.includes(crate.barcode.toLowerCase())) {
        throw { code: "DUPLICATE_BARCODE", message: "Crate barcode is already in use." };
      }
      await crateRepo.add(crate);
      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "STORAGE_CRATE_CREATED",
        entityType: "CRATE",
        entityId: crate.id,
        newValue: crate,
        reason: reason.trim(),
      });
      return { crate };
    });
  },

  async moveStorageCrate(
    crateId: string,
    destination: { rowId?: string; locationId?: string },
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ crate: StorageCrate }>> {
    return Api.call(async () => {
      if (!can(actingUser, "movement.perform") && !can(actingUser, "master.manage")) {
        throw { code: "FORBIDDEN", message: "movement.perform permission is required to move a crate." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "A reason of at least 5 characters is required." };
      }
      const [crate, rows, racks, locations, allTrays, allEvents, allCrates] = await Promise.all([
        crateRepo.getById(crateId),
        rackRowRepo.getAll(),
        rackRepo.getAll(),
        locRepo.getAll(),
        trayRepo.getAll(),
        eventRepo.getAll(),
        crateRepo.getAll(),
      ]);
      if (!crate?.active) throw { code: "NOT_FOUND", message: "Active crate not found." };
      if (!allTrays.some((tray) => tray.crateId === crateId)) {
        throw { code: "EMPTY_CRATE", message: "Add at least one tray to this crate before moving it." };
      }
      if (Boolean(destination.rowId) === Boolean(destination.locationId)) {
        throw { code: "INVALID_DESTINATION", message: "Select one rack row or one location as the crate destination." };
      }
      const targetRow = rows.find((row) => row.id === destination.rowId && row.active);
      if (destination.rowId && !targetRow) {
        throw { code: "INVALID_ROW", message: "Select an active rack row." };
      }
      let targetLocation = locations.find((location) => location.id === destination.locationId && location.active);
      if (destination.locationId && !targetLocation) {
        throw { code: "INVALID_LOCATION", message: "Select an active location." };
      }
      if (targetRow) {
        const targetRack = racks.find((rack) => rack.id === targetRow.rackId && rack.active);
        targetLocation = locations.find((location) => location.id === targetRack?.coldRoomId && location.active);
        if (!targetRack || !targetLocation) {
          throw { code: "INVALID_ROW", message: "The selected row must belong to an active rack in an active cold room." };
        }
      }
      if (targetRow?.id === crate.rowId && targetLocation?.id === crate.locationId) {
        throw { code: "UNCHANGED_LOCATION", message: "Select a different crate destination." };
      }
      const oldRow = rows.find((row) => row.id === crate.rowId);
      const oldRack = racks.find((rack) => rack.id === oldRow?.rackId);
      const oldLocation = locations.find((location) => location.id === (oldRack?.coldRoomId || crate.locationId));
      const newRack = racks.find((rack) => rack.id === targetRow?.rackId);
      const position = (row: RackRow | undefined, rack: Rack | undefined, location: Location | undefined) =>
        row && rack ? `${location?.name || "Cold Room"} / ${rack.code} / Row ${row.rowNumber}` : location?.name || "Unplaced";
      const oldPosition = position(oldRow, oldRack, oldLocation);
      const newPosition = position(targetRow, newRack, targetLocation);
      const updated = { ...crate, rowId: targetRow?.id, locationId: targetLocation?.id };
      await crateRepo.update(crateId, updated);
      const affectedRoomIds = new Set(
        [oldLocation, targetLocation]
          .filter((location): location is Location => location?.type === "COLD_ROOM")
          .map((location) => location.id)
      );
      await updateRoomCratePeaks(
        locations,
        allCrates,
        allCrates.map((item) => item.id === crateId ? updated : item),
        racks,
        racks,
        rows,
        affectedRoomIds
      );
      const at = TimeService.now();
      const containedTrays = allTrays.filter((tray) => tray.crateId === crateId);
      const movedTrays = containedTrays.map((tray) => ({
        ...tray,
        locationId: targetLocation?.id,
        equipmentId: undefined,
        updatedAt: at,
        version: tray.version + 1,
      }));
      const movedEvents: MovementEvent[] = containedTrays.map((tray, index) => ({
        id: `${tray.id}-crate-transfer-${Date.now()}-${index}`,
        binderId: tray.binderId,
        trayId: tray.id,
        type: "TRANSFER",
        stageId: tray.stageId,
        from: oldPosition,
        to: newPosition,
        locationId: targetLocation?.id,
        locationName: targetLocation?.name,
        remarks: reason.trim(),
        at,
        by: actingUser.userId,
      }));
      if (movedTrays.length) {
        await trayRepo.saveAll(allTrays.map((tray) => movedTrays.find((moved) => moved.id === tray.id) || tray));
        await eventRepo.saveAll([...allEvents, ...movedEvents]);
      }
      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "STORAGE_CRATE_MOVED",
        entityType: "CRATE",
        entityId: crateId,
        oldValue: oldPosition,
        newValue: newPosition,
        reason: reason.trim(),
      });
      return { crate: updated };
    });
  },

  async updateStorageCrateContents(
    crateId: string,
    changes: { addTrayIds: string[]; removeTrayIds: string[] },
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ added: ProductTray[]; removed: ProductTray[] }>> {
    return Api.call(async () => {
      if (!can(actingUser, "movement.perform") && !can(actingUser, "master.manage")) {
        throw { code: "FORBIDDEN", message: "movement.perform permission is required to change crate contents." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "A reason of at least 5 characters is required." };
      }
      const addIds = new Set(changes.addTrayIds);
      const removeIds = new Set(changes.removeTrayIds);
      const addIdList = Array.from(addIds);
      const removeIdList = Array.from(removeIds);
      if (addIds.size !== changes.addTrayIds.length || removeIds.size !== changes.removeTrayIds.length) {
        throw { code: "DUPLICATE_TRAY", message: "A tray can only be listed once in a crate update." };
      }
      if (addIds.size === 0 && removeIds.size === 0) {
        throw { code: "EMPTY_CRATE_UPDATE", message: "Scan trays to add or select trays to remove before submitting." };
      }
      if (addIdList.some((id) => removeIds.has(id))) {
        throw { code: "CONFLICTING_CRATE_UPDATE", message: "The same tray cannot be added and removed in one update." };
      }

      const [crate, crates, rows, racks, locations, allTrays, allEvents, binders] = await Promise.all([
        crateRepo.getById(crateId),
        crateRepo.getAll(),
        rackRowRepo.getAll(),
        rackRepo.getAll(),
        locRepo.getAll(),
        trayRepo.getAll(),
        eventRepo.getAll(),
        binderRepo.getAll(),
      ]);
      if (!crate?.active) throw { code: "NOT_FOUND", message: "Active crate not found." };
      const trayById = new Map(allTrays.map((tray) => [tray.id, tray]));
      const additions = addIdList.map((id) => trayById.get(id));
      const removals = removeIdList.map((id) => trayById.get(id));
      if (additions.some((tray) => !tray) || removals.some((tray) => !tray)) {
        throw { code: "TRAY_NOT_FOUND", message: "One or more selected tray barcodes are not registered." };
      }
      const validAdditions = additions.filter((tray): tray is ProductTray => Boolean(tray));
      if (additions.some((tray) => tray?.crateId === crateId)) {
        throw { code: "TRAY_ALREADY_IN_CRATE", message: "A selected tray is already in this crate." };
      }
      if (removals.some((tray) => tray?.crateId !== crateId)) {
        throw { code: "TRAY_NOT_IN_CRATE", message: "A selected tray is no longer in this crate." };
      }
      const binderById = new Map(binders.map((item) => [item.id, item]));
      const finalCrateTrays = [
        ...allTrays.filter((tray) => tray.crateId === crateId && !removeIds.has(tray.id)),
        ...validAdditions,
      ];
      const productKeys = finalCrateTrays.map((tray) => getProductIdentityKey(binderById.get(tray.binderId)));
      if (productKeys.some((key) => !key)) {
        throw { code: "TRAY_PRODUCT_NOT_FOUND", message: "A tray's product could not be verified; pallet contents were not changed." };
      }
      if (new Set(productKeys).size > 1) {
        throw { code: "MIXED_PRODUCT_CRATE", message: "A pallet can contain trays from only one product. Remove or move the other product's trays first." };
      }

      const crateRow = rows.find((row) => row.id === crate.rowId && row.active);
      const crateRack = racks.find((rack) => rack.id === crateRow?.rackId && rack.active);
      const crateLocation = locations.find((location) =>
        location.id === (crateRack?.coldRoomId || crate.locationId) && location.active
      );
      if (crate.rowId && (!crateRow || !crateRack || !crateLocation)) {
        throw { code: "INVALID_CRATE_LOCATION", message: "Move this crate to a valid row or location before changing its contents." };
      }

      const at = TimeService.now();
      const affectedIds = new Set(addIdList.concat(removeIdList));
      const updatedTrays = allTrays.map((tray) => {
        if (!affectedIds.has(tray.id)) return tray;
        const adding = addIds.has(tray.id);
        return {
          ...tray,
          crateId: adding ? crate.id : undefined,
          locationId: crateLocation?.id,
          equipmentId: undefined,
          updatedAt: at,
          version: tray.version + 1,
        };
      });
      const crateLocationText = crateLocation?.name || "Unplaced";
      const events: MovementEvent[] = [...additions, ...removals].flatMap((tray, index) => {
        if (!tray) return [];
        const adding = addIds.has(tray.id);
        const oldCrate = crates.find((item) => item.id === tray.crateId);
        return [{
          id: `${tray.id}-crate-content-${Date.now()}-${index}`,
          binderId: tray.binderId,
          trayId: tray.id,
          type: "TRANSFER",
          stageId: tray.stageId,
          from: adding ? (oldCrate ? `Crate ${oldCrate.code}` : locations.find((item) => item.id === tray.locationId)?.name || "Uncrated") : `Crate ${crate.code}`,
          to: adding ? `Crate ${crate.code} · ${crateLocationText}` : `Uncrated · ${crateLocationText}`,
          locationId: crateLocation?.id,
          locationName: crateLocation?.name,
          remarks: reason.trim(),
          at,
          by: actingUser.userId,
        }];
      });
      await trayRepo.saveAll(updatedTrays);
      await eventRepo.saveAll([...allEvents, ...events]);
      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "STORAGE_CRATE_CONTENTS_UPDATED",
        entityType: "CRATE",
        entityId: crateId,
        oldValue: {
          added: additions.map((tray) => ({ barcode: tray?.barcode, previousCrateId: tray?.crateId })),
          removed: removals.map((tray) => ({ barcode: tray?.barcode, crateId: crate.id })),
        },
        newValue: {
          added: additions.map((tray) => ({ barcode: tray?.barcode, crateId: crate.id })),
          removed: removals.map((tray) => ({ barcode: tray?.barcode, crateId: undefined })),
        },
        reason: reason.trim(),
      });
      return {
        added: updatedTrays.filter((tray) => addIds.has(tray.id)),
        removed: allTrays.filter((tray) => removeIds.has(tray.id)),
      };
    });
  },

  async moveBinder(
    id: string,
    nextStageId: string,
    actingUser: User,
    actingRole: Role,
    remarks: string,
    locationId: string,
    equipmentId: string
  ): Promise<ApiResponse<{ binder: Binder; events: MovementEvent[]; durationMs: number }>> {
    return Api.call(async () => {
      const groups = await groupRepo.getAll();
      const activeRoles = rolesForUser(actingUser, groups);
      const allowedRole = actingRole === "ADMIN" || actingRole === "INITIATOR";
      if (
        actingUser.status !== "ACTIVE" ||
        !allowedRole ||
        !activeRoles.includes(actingRole) ||
        !can(actingUser, "movement.perform")
      ) {
        throw { code: "FORBIDDEN", message: "Only an authorized Admin or Initiator can move products." };
      }
      if (!remarks || remarks.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Movement remarks must contain at least 5 characters." };
      }
      const [locations, equipment] = await Promise.all([locRepo.getAll(), getEquipmentCatalog()]);
      const location = locations.find((item) => item.id === locationId && item.active);
      const selectedEquipment = equipment.find((item) =>
        item.id === equipmentId && item.active && item.locationId === locationId
      );
      if (!location) throw { code: "INVALID_LOCATION", message: "Select an active movement location." };
      if (!selectedEquipment) {
        throw { code: "INVALID_EQUIPMENT", message: "Select equipment assigned to the chosen location." };
      }

      const binder = await binderRepo.getById(id);
      if (!binder) throw { code: "NOT_FOUND", message: `Binder with ID ${id} not found.` };
      if ((await trayRepo.getAll()).some((tray) => tray.binderId === id)) {
        throw { code: "TRAY_SCAN_REQUIRED", message: "Move this batch by scanning an individual tray barcode." };
      }
      if (binder.locked) {
        throw { code: "BINDER_LOCKED", message: "This product record is locked and cannot be moved." };
      }

      const stages = (await Storage.getItem<WorkflowStage[]>("workflow_stages", [])) || [];
      const currentStage = stages.find((stage) => stage.id === binder.stageId);
      const nextStage = stages.find((stage) => stage.id === nextStageId);
      if (!currentStage || !nextStage || !currentStage.nextStageIds.includes(nextStageId)) {
        throw { code: "INVALID_TRANSITION", message: "That product phase transition is not configured." };
      }
      if (actingRole === "INITIATOR" && !nextStage.allowedRoles.includes("INITIATOR")) {
        throw { code: "FORBIDDEN", message: "Initiators are not authorized for the selected destination phase." };
      }

      const at = TimeService.now();
      const allEvents = await eventRepo.getAll();
      const lastStageEntry = allEvents
        .filter((event) => event.binderId === id && event.type === "STAGE_ENTER" && event.stageId === currentStage.id)
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
      const startedAt = Date.parse(lastStageEntry?.at || binder.updatedAt);
      const durationMs = Number.isFinite(startedAt) ? Math.max(0, Date.parse(at) - startedAt) : 0;
      const eventId = `move-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const exitEvent: MovementEvent = {
        id: `${eventId}-exit`,
        binderId: id,
        type: "STAGE_EXIT",
        stageId: currentStage.id,
        from: currentStage.name,
        to: nextStage.name,
        locationId: location.id,
        locationName: location.name,
        equipmentId: selectedEquipment.id,
        remarks: remarks.trim(),
        at,
        by: actingUser.userId,
        durationMs,
      };
      const enterEvent: MovementEvent = {
        id: `${eventId}-enter`,
        binderId: id,
        type: "STAGE_ENTER",
        stageId: nextStage.id,
        from: currentStage.name,
        to: nextStage.name,
        locationId: location.id,
        locationName: location.name,
        equipmentId: selectedEquipment.id,
        remarks: remarks.trim(),
        at,
        by: actingUser.userId,
      };
      const updatedBinder: Binder = {
        ...binder,
        stageId: nextStage.id,
        locationId: location.id,
        equipmentId: selectedEquipment.id,
        ...(location.type === "COLD_ROOM"
          ? { coldRoomId: location.id, areaId: undefined }
          : { areaId: location.id, coldRoomId: undefined }),
        updatedAt: at,
        version: binder.version + 1,
      };

      await binderRepo.update(id, updatedBinder);
      await eventRepo.saveAll([...allEvents, exitEvent, enterEvent]);
      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "PRODUCT_STAGE_MOVED",
        entityType: "BINDER",
        entityId: id,
        oldValue: {
          stageId: currentStage.id,
          stageName: currentStage.name,
          locationId: binder.locationId,
          equipmentId: binder.equipmentId,
        },
        newValue: {
          stageId: nextStage.id,
          stageName: nextStage.name,
          durationMs,
          locationId: location.id,
          equipmentId: selectedEquipment.id,
        },
        reason: remarks.trim(),
      });

      return { binder: updatedBinder, events: [...allEvents, exitEvent, enterEvent], durationMs };
    });
  },

  async moveTray(
    trayId: string,
    nextStageId: string,
    actingUser: User,
    actingRole: Role,
    remarks: string,
    locationId: string,
    equipmentId: string,
    confirmedCrateId?: string
  ): Promise<ApiResponse<{ binder: Binder; tray: ProductTray; events: MovementEvent[]; durationMs: number }>> {
    return Api.call(async () => {
      const groups = await groupRepo.getAll();
      const activeRoles = rolesForUser(actingUser, groups);
      if (
        actingUser.status !== "ACTIVE" ||
        !["ADMIN", "INITIATOR"].includes(actingRole) ||
        !activeRoles.includes(actingRole) ||
        !can(actingUser, "movement.perform")
      ) {
        throw { code: "FORBIDDEN", message: "Only an authorized Admin or Initiator can move trays." };
      }
      if (!remarks || remarks.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Movement remarks must contain at least 5 characters." };
      }

      const [locations, equipment] = await Promise.all([locRepo.getAll(), getEquipmentCatalog()]);
      const location = locations.find((item) => item.id === locationId && item.active);
      const selectedEquipment = equipment.find((item) =>
        item.id === equipmentId && item.active && item.locationId === locationId
      );
      if (!location) throw { code: "INVALID_LOCATION", message: "Select an active movement location." };
      if (!selectedEquipment) {
        throw { code: "INVALID_EQUIPMENT", message: "Select equipment assigned to the chosen location." };
      }

      const tray = await trayRepo.getById(trayId);
      if (!tray) throw { code: "NOT_FOUND", message: `Tray ${trayId} was not found.` };
      if (tray.crateId && confirmedCrateId !== tray.crateId) {
        throw {
          code: "CRATE_REMOVAL_CONFIRMATION_REQUIRED",
          message: "Confirm removal of this tray from its current pallet before moving it to another phase.",
        };
      }
      if (!tray.crateId && confirmedCrateId) {
        throw { code: "CRATE_STATE_CHANGED", message: "The tray's pallet assignment changed. Scan the tray again before moving it." };
      }
      const binder = await binderRepo.getById(tray.binderId);
      if (!binder) throw { code: "NOT_FOUND", message: `Batch ${tray.binderId} for this tray was not found.` };
      if (binder.locked || tray.locked) {
        throw { code: "BINDER_LOCKED", message: "This batch or tray is locked and cannot be moved." };
      }
      const currentCrate = tray.crateId ? await crateRepo.getById(tray.crateId) : undefined;
      const removedFromCrate = tray.crateId
        ? currentCrate?.code || tray.crateId
        : undefined;

      const stages = (await Storage.getItem<WorkflowStage[]>("workflow_stages", [])) || [];
      const currentStage = stages.find((stage) => stage.id === tray.stageId);
      const nextStage = stages.find((stage) => stage.id === nextStageId);
      if (!currentStage || !nextStage || !currentStage.nextStageIds.includes(nextStageId)) {
        throw { code: "INVALID_TRANSITION", message: "That tray phase transition is not configured." };
      }
      if (actingRole === "INITIATOR" && !nextStage.allowedRoles.includes("INITIATOR")) {
        throw { code: "FORBIDDEN", message: "Initiators are not authorized for the selected destination phase." };
      }

      const at = TimeService.now();
      const allEvents = await eventRepo.getAll();
      const lastStageEntry = allEvents
        .filter((event) =>
          event.trayId === tray.id &&
          event.type === "STAGE_ENTER" &&
          event.stageId === currentStage.id
        )
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
      const startedAt = Date.parse(lastStageEntry?.at || tray.updatedAt);
      const durationMs = Number.isFinite(startedAt) ? Math.max(0, Date.parse(at) - startedAt) : 0;
      const eventId = `tray-move-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const movementEvents: MovementEvent[] = [
        {
          id: `${eventId}-exit`,
          binderId: binder.id,
          trayId: tray.id,
          type: "STAGE_EXIT",
          stageId: currentStage.id,
          from: currentStage.name,
          to: nextStage.name,
          locationId: location.id,
          locationName: location.name,
          equipmentId: selectedEquipment.id,
          remarks: removedFromCrate
            ? `${remarks.trim()} · Removed from pallet ${removedFromCrate} during phase movement.`
            : remarks.trim(),
          at,
          by: actingUser.userId,
          durationMs,
        },
        {
          id: `${eventId}-enter`,
          binderId: binder.id,
          trayId: tray.id,
          type: "STAGE_ENTER",
          stageId: nextStage.id,
          from: currentStage.name,
          to: nextStage.name,
          locationId: location.id,
          locationName: location.name,
          equipmentId: selectedEquipment.id,
          remarks: removedFromCrate
            ? `${remarks.trim()} · Removed from pallet ${removedFromCrate} during phase movement.`
            : remarks.trim(),
          at,
          by: actingUser.userId,
        },
      ];
      const updatedTray: ProductTray = {
        ...tray,
        stageId: nextStage.id,
        locationId: location.id,
        equipmentId: selectedEquipment.id,
        crateId: tray.crateId ? undefined : tray.crateId,
        updatedAt: at,
        version: tray.version + 1,
      };
      const updatedBinder: Binder = {
        ...binder,
        updatedAt: at,
        version: binder.version + 1,
      };

      const persistedTray = await trayRepo.update(tray.id, updatedTray);
      if (!persistedTray) {
        throw { code: "PERSISTENCE_ERROR", message: "The tray movement could not be saved." };
      }
      await binderRepo.update(binder.id, updatedBinder);
      await eventRepo.saveAll([...allEvents, ...movementEvents]);
      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "TRAY_STAGE_MOVED",
        entityType: "TRAY",
        entityId: tray.id,
        oldValue: {
          trayNumber: tray.trayNumber,
          stageId: currentStage.id,
          locationId: tray.locationId,
          equipmentId: tray.equipmentId,
          crateId: tray.crateId,
          crateCode: removedFromCrate,
        },
        newValue: {
          trayNumber: tray.trayNumber,
          stageId: nextStage.id,
          durationMs,
          locationId: location.id,
          equipmentId: selectedEquipment.id,
          crateId: undefined,
          removedFromCrate,
        },
        reason: remarks.trim(),
      });

      return { binder: updatedBinder, tray: updatedTray, events: [...allEvents, ...movementEvents], durationMs };
    });
  },

  async issueBinderBarcode(
    id: string,
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ binder: Binder }>> {
    return Api.call(async () => {
      if (!can(actingUser, "barcode.manage")) {
        throw { code: "FORBIDDEN", message: "barcode.manage permission required to issue product labels." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "A reason of at least 5 characters is required." };
      }

      const binder = await binderRepo.getById(id);
      if (!binder) throw { code: "NOT_FOUND", message: `Binder with ID ${id} not found.` };
      if (binder.barcode) {
        throw { code: "BARCODE_ALREADY_ISSUED", message: `Product label ${binder.barcode} has already been issued.` };
      }

      const formats = (await Storage.getItem<BarcodeFormat[]>("barcode_formats", SEED_BARCODE_FORMATS)) || SEED_BARCODE_FORMATS;
      const format = formats.find((item) => item.entity === "BINDER") || SEED_BARCODE_FORMATS.find((item) => item.entity === "BINDER")!;
      const [binders, racks, pallets, locations, rows, crates] = await Promise.all([
        binderRepo.getAll(),
        rackRepo.getAll(),
        palletRepo.getAll(),
        locRepo.getAll(),
        rackRowRepo.getAll(),
        crateRepo.getAll(),
      ]);
      const existingCodes = new Set<string>([
        ...binders.flatMap((item) =>
          [item.id, item.barcode, item.lotNo, item.batchNo, ...(item.unitBarcodes || [])]
            .filter((value): value is string => Boolean(value))),
        ...racks.flatMap((item) => [item.id, item.code, item.barcode]),
        ...pallets.flatMap((item) => [item.id, item.code, item.barcode]),
        ...rows.flatMap((item) => [item.id, item.code, item.barcode]),
        ...crates.flatMap((item) => [item.id, item.code, item.barcode]),
        ...locations.flatMap((item) => [item.code, item.barcode].filter((value): value is string => Boolean(value))),
      ]);
      const counters = (await Storage.getItem<Record<string, number>>("barcode_seq_counters", { RACK: 6, PALLET: 112, BINDER: 6 })) || { RACK: 6, PALLET: 112, BINDER: 6 };
      const startSeq = (counters.BINDER || 0) + 1;
      const generated = generateUniqueBarcodeBatch(format, 1, startSeq, existingCodes);
      const barcode = generated.barcodes[0];
      const updatedBinder = { ...binder, barcode };

      await binderRepo.update(id, updatedBinder);
      counters.BINDER = generated.finalSeq - 1;
      await Storage.setItem("barcode_seq_counters", counters);
      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "PRODUCT_BARCODE_ISSUED",
        entityType: "BINDER",
        entityId: id,
        newValue: { barcode },
        reason: reason.trim(),
      });

      return { binder: updatedBinder };
    });
  },

  async issueTrayBarcodes(
    id: string,
    trayCount: number,
    actingUser: User,
    reason: string,
    capacity?: number
  ): Promise<ApiResponse<{ binder: Binder; trays: ProductTray[] }>> {
    return Api.call(async () => {
      if (
        actingUser.status !== "ACTIVE" ||
        (!can(actingUser, "binder.create") && !can(actingUser, "barcode.manage"))
      ) {
        throw { code: "FORBIDDEN", message: "Batch creation or barcode management permission is required." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "A reason of at least 5 characters is required." };
      }
      if (!Number.isSafeInteger(trayCount) || trayCount < 1 || trayCount > MAX_TRAYS_PER_BATCH) {
        throw {
          code: "INVALID_TRAY_COUNT",
          message: `Tray count must be a whole number between 1 and ${MAX_TRAYS_PER_BATCH}.`,
        };
      }

      const binder = await binderRepo.getById(id);
      if (!binder) throw { code: "NOT_FOUND", message: `Binder with ID ${id} not found.` };
      if (binder.locked) {
        throw { code: "BINDER_LOCKED", message: "This product record is locked and cannot be assigned trays." };
      }
      const currentTrays = await trayRepo.getAll();
      const binderTrays = currentTrays.filter((tray) => tray.binderId === id);
      const maxTrayCount = binder.trayCount ?? capacity;
      if (!Number.isSafeInteger(maxTrayCount) || !maxTrayCount || maxTrayCount < 1 || maxTrayCount > MAX_TRAYS_PER_BATCH) {
        throw { code: "INVALID_TRAY_CAPACITY", message: `Set a maximum tray capacity between 1 and ${MAX_TRAYS_PER_BATCH}.` };
      }
      if (binder.trayCount !== undefined && capacity !== undefined && capacity !== binder.trayCount) {
        throw { code: "TRAY_CAPACITY_FIXED", message: "The maximum tray capacity is fixed after batch creation." };
      }
      if (binderTrays.length + trayCount > maxTrayCount) {
        throw {
          code: "TRAY_CAPACITY_EXCEEDED",
          message: `This batch has ${maxTrayCount - binderTrays.length} tray barcode slots remaining.`,
        };
      }
      const stageList = (await Storage.getItem<WorkflowStage[]>("workflow_stages", [])) || [];
      const currentStage = stageList.find((stage) => stage.id === binder.stageId);
      if (!currentStage) {
        throw { code: "WORKFLOW_NOT_CONFIGURED", message: "The batch current phase is not configured." };
      }

      const formats = (await Storage.getItem<BarcodeFormat[]>("barcode_formats", SEED_BARCODE_FORMATS)) || SEED_BARCODE_FORMATS;
      const format = formats.find((item) => item.entity === "TRAY") || SEED_BARCODE_FORMATS.find((item) => item.entity === "TRAY")!;
      const [binders, racks, pallets, locations, rows, crates] = await Promise.all([
        binderRepo.getAll(),
        rackRepo.getAll(),
        palletRepo.getAll(),
        locRepo.getAll(),
        rackRowRepo.getAll(),
        crateRepo.getAll(),
      ]);
      const existingCodes = new Set<string>([
        ...binders.flatMap((item) =>
          [item.id, item.barcode, item.lotNo, item.batchNo, ...(item.unitBarcodes || [])]
            .filter((value): value is string => Boolean(value))),
        ...currentTrays.map((tray) => tray.barcode),
        ...racks.flatMap((item) => [item.id, item.code, item.barcode]),
        ...pallets.flatMap((item) => [item.id, item.code, item.barcode]),
        ...rows.flatMap((item) => [item.id, item.code, item.barcode]),
        ...crates.flatMap((item) => [item.id, item.code, item.barcode]),
        ...locations.flatMap((item) => [item.code, item.barcode].filter((value): value is string => Boolean(value))),
      ]);
      const counters = (await Storage.getItem<Record<string, number>>("barcode_seq_counters", {
        RACK: 6,
        PALLET: 112,
        BINDER: 6,
        TRAY: 0,
      })) || { RACK: 6, PALLET: 112, BINDER: 6, TRAY: 0 };
      const generated = generateUniqueBarcodeBatch(
        format,
        trayCount,
        (counters.TRAY || 0) + 1,
        existingCodes
      );
      const at = TimeService.now();
      const locationId = binder.locationId || binder.coldRoomId || binder.areaId;
      const location = locations.find((item) => item.id === locationId);
      const firstTrayNumber = binderTrays.reduce((last, tray) => Math.max(last, tray.trayNumber), 0) + 1;
      const issuedTrays: ProductTray[] = generated.barcodes.map((barcode, index) => ({
        id: `${binder.id}-tray-${String(firstTrayNumber + index).padStart(4, "0")}`,
        binderId: binder.id,
        trayNumber: firstTrayNumber + index,
        barcode,
        quantity: 0,
        creationDate: at.slice(0, 10),
        inspectionStatus: "UNINSPECTED",
        stageId: binder.stageId,
        locationId,
        equipmentId: binder.equipmentId,
        createdAt: at,
        updatedAt: at,
        version: 1,
        locked: false,
      }));
      const trackingStartRemark =
        "Tray-level tracking started when tray labels were issued; earlier tray movement history is unavailable.";
      const initialEvents: MovementEvent[] = issuedTrays.map((tray) => ({
        id: `${tray.id}-stage-enter`,
        binderId: binder.id,
        trayId: tray.id,
        type: "STAGE_ENTER",
        stageId: currentStage.id,
        to: currentStage.name,
        locationId,
        locationName: location?.name,
        equipmentId: binder.equipmentId,
        remarks: trackingStartRemark,
        at,
        by: actingUser.userId,
      }));
      const updatedBinder = {
        ...binder,
        trayCount: maxTrayCount,
        updatedAt: at,
        version: binder.version + 1,
      };
      const persistedBinder = await binderRepo.update(id, updatedBinder);
      if (!persistedBinder) {
        throw { code: "PERSISTENCE_ERROR", message: "The tray count could not be saved to this batch." };
      }
      await trayRepo.saveAll([...currentTrays, ...issuedTrays]);
      await eventRepo.saveAll([...(await eventRepo.getAll()), ...initialEvents]);
      counters.TRAY = generated.finalSeq - 1;
      await Storage.setItem("barcode_seq_counters", counters);
      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "TRAY_BARCODES_ISSUED",
        entityType: "BINDER",
        entityId: id,
        newValue: {
          trayCapacity: maxTrayCount,
          issuedThisRequest: issuedTrays.length,
          issuedTotal: binderTrays.length + issuedTrays.length,
          remaining: maxTrayCount - binderTrays.length - issuedTrays.length,
          firstBarcode: issuedTrays[0].barcode,
          lastBarcode: issuedTrays[issuedTrays.length - 1].barcode,
        },
        reason: reason.trim(),
      });

      return { binder: updatedBinder, trays: issuedTrays };
    });
  },

  // --- Masters Endpoints (SPEC §9 & Phase 4 S20) ---
  async getMasters(): Promise<
    ApiResponse<{
      departments: Department[];
      locations: Location[];
      racks: Rack[];
      pallets: Pallet[];
    }>
  > {
    return Api.call(async () => {
      const [departments, locations, racks, pallets] = await Promise.all([
        deptRepo.getAll(),
        locRepo.getAll(),
        rackRepo.getAll(),
        palletRepo.getAll(),
      ]);
      return { departments, locations, racks, pallets };
    });
  },

  async getMasterEntities<T = any>(
    type: "departments" | "locations" | "racks" | "pallets"
  ): Promise<ApiResponse<T[]>> {
    return Api.call(async () => {
      switch (type) {
        case "departments":
          return (await deptRepo.getAll()) as unknown as T[];
        case "locations":
          return (await locRepo.getAll()) as unknown as T[];
        case "racks":
          return (await rackRepo.getAll()) as unknown as T[];
        case "pallets":
          return (await palletRepo.getAll()) as unknown as T[];
        default:
          throw { code: "INVALID_ENTITY_TYPE", message: `Unknown master entity type: ${type}` };
      }
    });
  },

  async createMasterEntity(
    type: "departments" | "locations" | "racks" | "pallets",
    payload: any,
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ entity: any }>> {
    return Api.call(async () => {
      if (!can(actingUser, "master.manage")) {
        throw { code: "FORBIDDEN", message: "Access Denied: master.manage permission required." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory regulatory Reason for Change must be provided." };
      }
      if (!payload.code || !payload.code.trim()) {
        throw { code: "VALIDATION_ERROR", message: "Entity Code is required and cannot be empty." };
      }

      const cleanCode = payload.code.trim().toUpperCase();

      if (type === "departments") {
        const existing = await deptRepo.getAll();
        if (existing.some((d) => d.code.toUpperCase() === cleanCode)) {
          throw { code: "DUPLICATE_CODE", message: `Department code "${cleanCode}" already exists.` };
        }
        const newDept: Department = {
          id: payload.id || `dept-${cleanCode.toLowerCase()}`,
          code: cleanCode,
          name: payload.name.trim(),
          active: payload.active !== undefined ? payload.active : true,
        };
        await deptRepo.add(newDept);
        await AuditService.appendEntry({
          userId: actingUser.userId,
          fullName: actingUser.fullName,
          action: "CREATE",
          entityType: "DEPARTMENT",
          entityId: newDept.id,
          reason,
          newValue: newDept,
        });
        return { entity: newDept };
      }

      if (type === "locations") {
        const existing = await locRepo.getAll();
        if (existing.some((l) => l.code.toUpperCase() === cleanCode)) {
          throw { code: "DUPLICATE_CODE", message: `Location code "${cleanCode}" already exists.` };
        }
        const locationType = payload.type || "COLD_ROOM";
        if (locationType !== "COLD_ROOM" && locationType !== "AREA") {
          throw { code: "INVALID_LOCATION_TYPE", message: "Select a cold room or process area." };
        }
        const name = typeof payload.name === "string" ? payload.name.trim() : "";
        if (!name) throw { code: "VALIDATION_ERROR", message: "Location name is required." };
        const barcode = typeof payload.barcode === "string" && payload.barcode.trim()
          ? payload.barcode.trim().toUpperCase()
          : `${locationType === "COLD_ROOM" ? "ROOM" : "AREA"}-${cleanCode}`;
        const [racks, rows, crates, trays, binders, pallets] = await Promise.all([
          rackRepo.getAll(),
          rackRowRepo.getAll(),
          crateRepo.getAll(),
          trayRepo.getAll(),
          binderRepo.getAll(),
          palletRepo.getAll(),
        ]);
        const existingBarcodes = [
          ...existing.flatMap((item) => [item.code, item.barcode]),
          ...racks.flatMap((item) => [item.code, item.barcode]),
          ...rows.flatMap((item) => [item.code, item.barcode]),
          ...crates.flatMap((item) => [item.code, item.barcode]),
          ...trays.map((item) => item.barcode),
          ...binders.flatMap((item) => [item.productCode, item.barcode, ...(item.unitBarcodes || [])]),
          ...pallets.flatMap((item) => [item.code, item.barcode]),
        ].filter((value): value is string => Boolean(value)).map((value) => value.toLowerCase());
        if (existingBarcodes.includes(barcode.toLowerCase())) {
          throw { code: "DUPLICATE_BARCODE", message: `Location barcode "${barcode}" is already assigned.` };
        }
        const newLoc: Location = {
          id: payload.id || `loc-${cleanCode.toLowerCase().replace(/[^a-z0-9]/g, "-")}`,
          code: cleanCode,
          barcode,
          name,
          type: locationType,
          departmentId: payload.departmentId,
          active: payload.active !== undefined ? payload.active : true,
          ...(locationType === "COLD_ROOM" ? { peakCrateCount: 0 } : {}),
        };
        await locRepo.add(newLoc);
        await AuditService.appendEntry({
          userId: actingUser.userId,
          fullName: actingUser.fullName,
          action: "CREATE",
          entityType: "LOCATION",
          entityId: newLoc.id,
          reason,
          newValue: newLoc,
        });
        return { entity: newLoc };
      }

      if (type === "racks") {
        const existing = await rackRepo.getAll();
        if (existing.some((r) => r.code.toUpperCase() === cleanCode)) {
          throw { code: "DUPLICATE_CODE", message: `Rack code "${cleanCode}" already exists.` };
        }
        const coldRoom = (await locRepo.getAll()).find(
          (location) => location.id === payload.coldRoomId && location.type === "COLD_ROOM" && location.active
        );
        if (!coldRoom) throw { code: "INVALID_COLD_ROOM", message: "Select an active cold room for this rack." };
        let barcode = payload.barcode ? payload.barcode.trim() : "";
        if (!barcode) {
          // Auto-generate barcode using active RACK format
          const formats = (await Storage.getItem<BarcodeFormat[]>("barcode_formats", SEED_BARCODE_FORMATS)) || SEED_BARCODE_FORMATS;
          const rackFormat = formats.find((f) => f.entity === "RACK") || SEED_BARCODE_FORMATS[0];
          const allRacks = await rackRepo.getAll();
          const existingCodes = new Set(allRacks.map((r) => r.barcode));
          const seq = existing.length + 1;
          const gen = generateUniqueBarcodeBatch(rackFormat, 1, seq, existingCodes, { locationCode: payload.coldRoomId });
          barcode = gen.barcodes[0] || cleanCode;
        } else if (existing.some((r) => r.barcode === barcode)) {
          throw { code: "DUPLICATE_BARCODE", message: `Barcode "${barcode}" is already assigned to another rack.` };
        }

        const newRack: Rack = {
          id: payload.id || `rk-${cleanCode.toLowerCase().replace(/[^a-z0-9]/g, "-")}`,
          code: cleanCode,
          barcode,
          coldRoomId: coldRoom.id,
          active: payload.active !== undefined ? payload.active : true,
        };
        await rackRepo.add(newRack);
        await AuditService.appendEntry({
          userId: actingUser.userId,
          fullName: actingUser.fullName,
          action: "CREATE",
          entityType: "RACK",
          entityId: newRack.id,
          reason,
          newValue: newRack,
        });
        return { entity: newRack };
      }

      if (type === "pallets") {
        const existing = await palletRepo.getAll();
        if (existing.some((p) => p.code.toUpperCase() === cleanCode)) {
          throw { code: "DUPLICATE_CODE", message: `Pallet code "${cleanCode}" already exists.` };
        }
        let barcode = payload.barcode ? payload.barcode.trim() : "";
        if (!barcode) {
          // Auto-generate barcode using active PALLET format
          const formats = (await Storage.getItem<BarcodeFormat[]>("barcode_formats", SEED_BARCODE_FORMATS)) || SEED_BARCODE_FORMATS;
          const palletFormat = formats.find((f) => f.entity === "PALLET") || SEED_BARCODE_FORMATS[1];
          const existingCodes = new Set(existing.map((p) => p.barcode));
          const seq = existing.length + 101;
          const gen = generateUniqueBarcodeBatch(palletFormat, 1, seq, existingCodes);
          barcode = gen.barcodes[0] || cleanCode;
        } else if (existing.some((p) => p.barcode === barcode)) {
          throw { code: "DUPLICATE_BARCODE", message: `Barcode "${barcode}" is already assigned to another pallet.` };
        }

        const newPallet: Pallet = {
          id: payload.id || `pl-${cleanCode.toLowerCase().replace(/[^a-z0-9]/g, "-")}`,
          code: cleanCode,
          barcode,
          rackId: payload.rackId || undefined,
          active: payload.active !== undefined ? payload.active : true,
        };
        await palletRepo.add(newPallet);
        await AuditService.appendEntry({
          userId: actingUser.userId,
          fullName: actingUser.fullName,
          action: "CREATE",
          entityType: "PALLET",
          entityId: newPallet.id,
          reason,
          newValue: newPallet,
        });
        return { entity: newPallet };
      }

      throw { code: "INVALID_ENTITY_TYPE", message: `Unknown master entity type: ${type}` };
    });
  },

  async updateMasterEntity(
    type: "departments" | "locations" | "racks" | "pallets",
    id: string,
    updates: any,
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ entity: any }>> {
    return Api.call(async () => {
      if (!can(actingUser, "master.manage")) {
        throw { code: "FORBIDDEN", message: "Access Denied: master.manage permission required." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory regulatory Reason for Change must be provided." };
      }

      let repo: EntityRepository<any>;
      switch (type) {
        case "departments": repo = deptRepo; break;
        case "locations": repo = locRepo; break;
        case "racks": repo = rackRepo; break;
        case "pallets": repo = palletRepo; break;
        default: throw { code: "INVALID_ENTITY_TYPE", message: `Unknown master entity type: ${type}` };
      }

      const entity = await repo.getById(id);
      if (!entity) throw { code: "NOT_FOUND", message: `${type} with ID ${id} not found.` };

      const oldVal = { ...entity };
      let rackLocationChange: {
        locations: Location[];
        racksBefore: Rack[];
        rows: RackRow[];
        crates: StorageCrate[];
        newColdRoomId: string;
      } | undefined;
      if (type === "racks") {
        const coldRoomId = updates.coldRoomId ?? entity.coldRoomId;
        const locations = await locRepo.getAll();
        const coldRoom = locations.find(
          (location) => location.id === coldRoomId && location.type === "COLD_ROOM" && location.active
        );
        if (!coldRoom) throw { code: "INVALID_COLD_ROOM", message: "A rack must belong to an active cold room." };
        if (coldRoomId !== entity.coldRoomId) {
          const [racksBefore, rows, crates] = await Promise.all([
            rackRepo.getAll(),
            rackRowRepo.getAll(),
            crateRepo.getAll(),
          ]);
          rackLocationChange = { locations, racksBefore, rows, crates, newColdRoomId: coldRoomId };
        }
      }
      if (type === "locations" && updates.type !== undefined && updates.type !== "COLD_ROOM" && updates.type !== "AREA") {
        throw { code: "INVALID_LOCATION_TYPE", message: "Select a cold room or process area." };
      }
      if (type === "locations" && updates.type === "AREA" && entity.type === "COLD_ROOM") {
        const assignedRacks = (await rackRepo.getAll()).some((rack) => rack.coldRoomId === id);
        if (assignedRacks) {
          throw { code: "LOCATION_HAS_RACKS", message: "Move all racks out of this room before changing it to a process area." };
        }
      }

      // Validate code uniqueness if changing code
      if (updates.code && updates.code.toUpperCase() !== entity.code.toUpperCase()) {
        const all = await repo.getAll();
        if (all.some((item) => item.id !== id && item.code.toUpperCase() === updates.code.toUpperCase())) {
          throw { code: "DUPLICATE_CODE", message: `Code "${updates.code}" is already in use by another record.` };
        }
      }

      // Barcode uniqueness check for rack or pallet
      if (updates.barcode && updates.barcode !== entity.barcode) {
        const all = await repo.getAll();
        if (all.some((item) => item.id !== id && item.barcode === updates.barcode)) {
          throw { code: "DUPLICATE_BARCODE", message: `Barcode "${updates.barcode}" is already assigned to another record.` };
        }
      }

      const updated = await repo.update(id, updates);
      if (rackLocationChange) {
        const racksAfter = rackLocationChange.racksBefore.map((rack) =>
          rack.id === id ? { ...rack, coldRoomId: rackLocationChange.newColdRoomId } : rack
        );
        await updateRoomCratePeaks(
          rackLocationChange.locations,
          rackLocationChange.crates,
          rackLocationChange.crates,
          rackLocationChange.racksBefore,
          racksAfter,
          rackLocationChange.rows,
          new Set([entity.coldRoomId, rackLocationChange.newColdRoomId])
        );
      }

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "MODIFY",
        entityType: type.toUpperCase(),
        entityId: id,
        oldValue: oldVal,
        newValue: updated,
        reason,
      });

      return { entity: updated };
    });
  },

  async activateMasterEntity(
    type: "departments" | "locations" | "racks" | "pallets",
    id: string,
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ entity: any }>> {
    return mockApi.updateMasterEntity(type, id, { active: true }, actingUser, reason);
  },

  async deactivateMasterEntity(
    type: "departments" | "locations" | "racks" | "pallets",
    id: string,
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ entity: any }>> {
    return mockApi.updateMasterEntity(type, id, { active: false }, actingUser, reason);
  },

  // --- Barcode Designer & Resolution Endpoints (SPEC R10 & S21) ---
  async getBarcodeFormats(): Promise<ApiResponse<BarcodeFormat[]>> {
    return Api.call(async () => {
      const formats = await Storage.getItem<BarcodeFormat[]>("barcode_formats", SEED_BARCODE_FORMATS);
      return formats || SEED_BARCODE_FORMATS;
    });
  },

  async updateBarcodeFormats(
    formats: BarcodeFormat[],
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ formats: BarcodeFormat[] }>> {
    return Api.call(async () => {
      if (!can(actingUser, "barcode.manage")) {
        throw { code: "FORBIDDEN", message: "Access Denied: barcode.manage permission required." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory regulatory Reason for Change must be provided." };
      }

      const oldFormats = (await Storage.getItem<BarcodeFormat[]>("barcode_formats", SEED_BARCODE_FORMATS)) || SEED_BARCODE_FORMATS;
      await Storage.setItem("barcode_formats", formats);

      // Note: Changing format does NOT alter already issued rack, pallet, or binder barcodes (R10)
      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "BARCODE_CONFIG",
        entityType: "CONFIG",
        entityId: "BARCODE_FORMATS",
        oldValue: oldFormats,
        newValue: formats,
        reason,
      });

      return { formats };
    });
  },

  async generateBarcodes(
    entity: "RACK" | "PALLET" | "BINDER" | "TRAY",
    count: number = 1,
    context?: { locationCode?: string; deptCode?: string },
    actingUser?: User,
    reason?: string
  ): Promise<ApiResponse<{ barcodes: string[]; entity: string }>> {
    return Api.call(async () => {
      const formats = (await Storage.getItem<BarcodeFormat[]>("barcode_formats", SEED_BARCODE_FORMATS)) || SEED_BARCODE_FORMATS;
      const format = formats.find((f) => f.entity === entity) || SEED_BARCODE_FORMATS.find((f) => f.entity === entity) || SEED_BARCODE_FORMATS[0];

      // Gather all existing barcodes across racks, pallets, and binders to guarantee zero duplicates
      const [racks, pallets, binders, trays] = await Promise.all([
        rackRepo.getAll(),
        palletRepo.getAll(),
        binderRepo.getAll(),
        trayRepo.getAll(),
      ]);

      const existingCodes = new Set<string>();
      racks.forEach((r) => { if (r.barcode) existingCodes.add(r.barcode); });
      pallets.forEach((p) => { if (p.barcode) existingCodes.add(p.barcode); });
      binders.forEach((b) => {
        [b.id, b.barcode, b.lotNo, b.batchNo, ...(b.unitBarcodes || [])].forEach((value) => {
          if (value) existingCodes.add(value);
        });
      });
      trays.forEach((tray) => existingCodes.add(tray.barcode));

      // Retrieve sequence counter
      const counters = (await Storage.getItem<Record<string, number>>("barcode_seq_counters", { RACK: 6, PALLET: 112, BINDER: 6 })) || { RACK: 6, PALLET: 112, BINDER: 6 };
      let startSeq = (counters[entity] || 0) + 1;

      const { barcodes, finalSeq } = generateUniqueBarcodeBatch(
        format,
        count,
        startSeq,
        existingCodes,
        context
      );

      counters[entity] = finalSeq - 1;
      await Storage.setItem("barcode_seq_counters", counters);

      if (actingUser && reason) {
        await AuditService.appendEntry({
          userId: actingUser.userId,
          fullName: actingUser.fullName,
          action: "BARCODE_GENERATION",
          entityType: entity,
          entityId: barcodes[0] || "BATCH",
          reason,
          newValue: { count, barcodes },
        });
      }

      return { barcodes, entity };
    });
  },

  async resolveBarcode(code: string): Promise<
    ApiResponse<{
      found: boolean;
      entityType?: "PALLET" | "RACK" | "ROW" | "CRATE" | "LOCATION" | "BINDER" | "TRAY";
      entity?: any;
      details?: string;
    }>
  > {
    return Api.call(async () => {
      const q = (code || "").trim();
      if (!q) {
        return { found: false };
      }

      const [pallets, racks, rows, crates, locations, binders, trays] = await Promise.all([
        palletRepo.getAll(),
        rackRepo.getAll(),
        rackRowRepo.getAll(),
        crateRepo.getAll(),
        locRepo.getAll(),
        binderRepo.getAll(),
        trayRepo.getAll(),
      ]);

      // 1. Pallet search
      const pallet = pallets.find(
        (p) => p.barcode.toLowerCase() === q.toLowerCase() || p.code.toLowerCase() === q.toLowerCase()
      );
      if (pallet) {
        return {
          found: true,
          entityType: "PALLET",
          entity: pallet,
          details: `Pallet ${pallet.code} (Status: ${pallet.active ? "ACTIVE" : "INACTIVE"})`,
        };
      }

      // 2. Rack search
      const rack = racks.find(
        (r) => r.barcode.toLowerCase() === q.toLowerCase() || r.code.toLowerCase() === q.toLowerCase()
      );
      if (rack) {
        const room = locations.find((location) => location.id === rack.coldRoomId);
        const rackRows = rows.filter((item) => item.rackId === rack.id);
        const rackCrates = crates.filter((item) => rackRows.some((rackRow) => rackRow.id === item.rowId));
        const rackTrays = trays.filter((tray) => rackCrates.some((item) => item.id === tray.crateId));
        return {
          found: true,
          entityType: "RACK",
          entity: rack,
          details: `Rack ${rack.code} · ${room?.name || "Cold room"} · ${rackRows.length} rows · ${rackCrates.length} crates · ${rackTrays.length} trays`,
        };
      }

      const row = rows.find((item) =>
        item.barcode.toLowerCase() === q.toLowerCase() || item.code.toLowerCase() === q.toLowerCase()
      );
      if (row) {
        const rackForRow = racks.find((item) => item.id === row.rackId);
        const room = locations.find((item) => item.id === rackForRow?.coldRoomId);
        const rowCrates = crates.filter((item) => item.rowId === row.id);
        const rowTrays = trays.filter((tray) => rowCrates.some((item) => item.id === tray.crateId));
        return {
          found: true,
          entityType: "ROW",
          entity: row,
          details: `${row.code} · ${rackForRow?.code || "Rack"} · ${room?.name || "Cold room"} · ${rowCrates.length} crates · ${rowTrays.length} trays`,
        };
      }

      const crate = crates.find((item) =>
        item.barcode.toLowerCase() === q.toLowerCase() || item.code.toLowerCase() === q.toLowerCase()
      );
      if (crate) {
        const crateTrays = trays.filter((tray) => tray.crateId === crate.id);
        const productQuantity = crateTrays.reduce((total, tray) => total + (tray.quantity || 0), 0);
        const crateRow = rows.find((item) => item.id === crate.rowId);
        const rackForCrate = racks.find((item) => item.id === crateRow?.rackId);
        const room = locations.find((item) => item.id === (rackForCrate?.coldRoomId || crate.locationId));
        const position = crateRow && rackForCrate
          ? `${room?.name || "Cold Room"} / ${rackForCrate.code} / Row ${crateRow.rowNumber}`
          : room?.name || "Unplaced";
        const crateTrayDetails = crateTrays.map((tray) => {
          const binder = binders.find((item) => item.id === tray.binderId);
          return `${tray.barcode} (${binder?.productName || "Product"}, Tray ${tray.trayNumber})`;
        });
        return {
          found: true,
          entityType: "CRATE",
          entity: crate,
          details: `${crate.code} · ${crate.barcode} · ${crateTrays.length === 0 ? "NEW" : "LOADED"} · ${crateTrays.length} trays · Product quantity ${productQuantity} · ${position} · Trays: ${crateTrayDetails.join(", ") || "none"}`,
        };
      }

      // Cold room labels use the location code as their stable barcode unless a label is stored.
      const location = locations.find((l) =>
        l.code.toLowerCase() === q.toLowerCase() ||
        l.barcode?.toLowerCase() === q.toLowerCase() ||
        l.name.toLowerCase() === q.toLowerCase()
      );
      if (location) {
        if (location.type === "COLD_ROOM") {
          const roomDetails = buildColdRoomDetails(location, racks, rows, crates, trays);
          const roomCrates = crates.filter(
            (item) => item.active && getCrateLocationId(item, rows, racks) === location.id
          );
          const roomTrays = trays.filter((tray) => roomCrates.some((item) => item.id === tray.crateId));
          const productQuantity = roomTrays.reduce((total, tray) => total + (tray.quantity || 0), 0);
          return {
            found: true,
            entityType: "LOCATION",
            entity: roomDetails,
            details: `${location.code} · Occupancy ${roomDetails.occupancy.currentCrates}/${roomDetails.occupancy.peakCrates} crates (${roomDetails.occupancy.percent}%) · ${roomDetails.racks.length} racks · ${roomTrays.length} trays · Product quantity ${productQuantity}`,
          };
        }
        const roomRacks = racks.filter((item) => item.coldRoomId === location.id);
        const roomRowIds = rows.filter((item) => roomRacks.some((rackItem) => rackItem.id === item.rackId)).map((item) => item.id);
        const roomCrates = crates.filter((item) =>
          item.locationId === location.id || Boolean(item.rowId && roomRowIds.includes(item.rowId))
        );
        const roomTrays = trays.filter((tray) => roomCrates.some((item) => item.id === tray.crateId));
        return {
          found: true,
          entityType: "LOCATION",
          entity: location,
          details: `${location.name} (${location.type}) · ${roomRacks.length} racks · ${roomCrates.length} crates · ${roomTrays.length} trays · Product quantity ${roomTrays.reduce((total, tray) => total + (tray.quantity || 0), 0)}`,
        };
      }

      const tray = trays.find((item) => item.barcode.toLowerCase() === q.toLowerCase());
      if (tray) {
        const binder = binders.find((item) => item.id === tray.binderId);
        const trayCrate = crates.find((item) => item.id === tray.crateId);
        const trayRow = rows.find((item) => item.id === trayCrate?.rowId);
        const trayRack = racks.find((item) => item.id === trayRow?.rackId);
        const location = locations.find((item) => item.id === (trayRack?.coldRoomId || trayCrate?.locationId || tray.locationId));
        const storagePosition = trayCrate
          ? `${trayCrate.code} (${trayCrate.barcode})${trayRow && trayRack ? ` · ${trayRack.code} / Row ${trayRow.rowNumber}` : ""} · ${location?.name || "Unplaced"}`
          : location?.name || "Unplaced";
        return {
          found: true,
          entityType: "TRAY",
          entity: tray,
          details: `${binder?.productName || "Product"} — Batch ${binder?.batchNo || tray.binderId} · Tray ${tray.trayNumber} · ${tray.barcode} · Crate/location: ${storagePosition} · Quantity ${tray.quantity ?? 0} · ${tray.inspectionStatus || "UNINSPECTED"} · Created ${tray.creationDate || tray.createdAt.slice(0, 10)} · Expires ${tray.expirationDate || "not set"}`,
        };
      }

      // 4. Binder search
      const binder = binders.find(
        (b) =>
          b.id.toLowerCase() === q.toLowerCase() ||
          b.barcode?.toLowerCase() === q.toLowerCase() ||
          b.unitBarcodes?.some((barcode) => barcode.toLowerCase() === q.toLowerCase()) ||
          b.lotNo.toLowerCase() === q.toLowerCase() ||
          b.batchNo.toLowerCase() === q.toLowerCase() ||
          b.productName.toLowerCase().includes(q.toLowerCase()) ||
          b.productCode?.toLowerCase() === q.toLowerCase()
      );
      if (binder) {
        return {
          found: true,
          entityType: "BINDER",
          entity: binder,
          details: `${binder.productName} — Lot: ${binder.lotNo} / Batch: ${binder.batchNo}`,
        };
      }

      return { found: false };
    });
  },

  async reprintBarcode(
    id: string,
    entityType: "RACK" | "PALLET" | "BINDER" | "TRAY" | "LOCATION" | "CRATE" | "ROW" | "AREA",
    labelSize: "50x25" | "100x50",
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ reprinted: boolean; entityId: string; labelSize: string }>> {
    return Api.call(async () => {
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory regulatory Reason for Reprint must be provided." };
      }

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "BARCODE_REPRINT",
        entityType,
        entityId: id,
        reason,
        field: "labelPrint",
        newValue: { labelSize, timestamp: TimeService.now() },
      });

      return { reprinted: true, entityId: id, labelSize };
    });
  },

  // --- Local self-test user/group fixtures; admin screens use directoryClient ---
  async getUsers(): Promise<ApiResponse<User[]>> {
    return Api.call(async () => {
      return (await userRepo.getAll()).map(toSafeUser);
    });
  },

  async createUser(
    payload: {
      userId: string;
      fullName: string;
      departmentId: string;
      groupIds: string[];
      eSignMeanings?: any[];
      password?: string;
    },
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ user: User; temporaryPassword: string }>> {
    return Api.call(async () => {
      if (!can(actingUser, "user.manage")) {
        throw { code: "FORBIDDEN", message: "Access Denied: user.manage permission required to provision users." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory regulatory Reason for Change must be provided." };
      }
      if (!payload.userId || !payload.fullName || !payload.departmentId || !payload.groupIds?.length) {
        throw { code: "VALIDATION_ERROR", message: "User ID, Full Name, Department, and at least one Group are required." };
      }

      const cleanUserId = payload.userId.trim();
      const allUsers = await userRepo.getAll();
      const existing = allUsers.find(
        (u) => u.userId.toLowerCase() === cleanUserId.toLowerCase()
      );
      if (existing) {
        throw {
          code: "DUPLICATE_USER_ID",
          message: `User ID "${cleanUserId}" is already in use or permanently retired. Under 21 CFR §11.10(d), User IDs can never be reused.`,
        };
      }

      const initialPassword = payload.password || `Temp#9${generateSalt(16)}`;
      const { hash: passwordHash, salt } = await hashPassword(initialPassword);
      const nowIso = TimeService.now();

      const newUser: User = {
        id: `u-${cleanUserId.toLowerCase()}`,
        userId: cleanUserId,
        fullName: payload.fullName.trim(),
        departmentId: payload.departmentId,
        groupIds: payload.groupIds,
        eSignMeanings: payload.eSignMeanings || [],
        status: "ACTIVE",
        failedAttempts: 0,
        mustChangePassword: true,
        passwordHash,
        salt,
        passwordHistory: [passwordHash],
        passwordChangedAt: nowIso,
      };

      await userRepo.add(newUser);

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "USER_MANAGEMENT",
        entityType: "USER",
        entityId: newUser.id,
        reason,
        newValue: {
          userId: newUser.userId,
          fullName: newUser.fullName,
          departmentId: newUser.departmentId,
          groupIds: newUser.groupIds,
          eSignMeanings: newUser.eSignMeanings,
          status: newUser.status,
        },
      });

      return { user: toSafeUser(newUser), temporaryPassword: initialPassword };
    });
  },

  async updateUser(
    id: string,
    updates: Partial<User>,
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ user: User }>> {
    return Api.call(async () => {
      if (!can(actingUser, "user.manage")) {
        throw { code: "FORBIDDEN", message: "Access Denied: user.manage permission required." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory regulatory Reason for Change must be provided." };
      }
      const user = await userRepo.getById(id);
      if (!user) throw { code: "NOT_FOUND", message: `User with ID ${id} not found.` };

      if (updates.userId && updates.userId.toLowerCase() !== user.userId.toLowerCase()) {
        throw { code: "IMMUTABLE_FIELD", message: "User ID is immutable after creation and cannot be modified." };
      }

      const oldState = {
        fullName: user.fullName,
        departmentId: user.departmentId,
        groupIds: [...user.groupIds],
        eSignMeanings: [...user.eSignMeanings],
        status: user.status,
      };

      if (updates.fullName !== undefined) user.fullName = updates.fullName.trim();
      if (updates.departmentId !== undefined) user.departmentId = updates.departmentId;
      if (updates.groupIds !== undefined) user.groupIds = updates.groupIds;
      if (updates.eSignMeanings !== undefined) user.eSignMeanings = updates.eSignMeanings;
      if (updates.status !== undefined) user.status = updates.status;

      const newState = {
        fullName: user.fullName,
        departmentId: user.departmentId,
        groupIds: user.groupIds,
        eSignMeanings: user.eSignMeanings,
        status: user.status,
      };

      await userRepo.update(id, user);

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "USER_MANAGEMENT",
        entityType: "USER",
        entityId: user.id,
        field: "profile",
        oldValue: oldState,
        newValue: newState,
        reason,
      });

      return { user: toSafeUser(user) };
    });
  },

  async lockUser(id: string, actingUser: User, reason: string): Promise<ApiResponse<{ user: User }>> {
    return Api.call(async () => {
      if (!can(actingUser, "user.manage")) {
        throw { code: "FORBIDDEN", message: "Access Denied: user.manage permission required." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory regulatory Reason must be provided." };
      }
      const user = await userRepo.getById(id);
      if (!user) throw { code: "NOT_FOUND", message: `User ${id} not found.` };

      const oldStatus = user.status;
      user.status = "LOCKED";
      await userRepo.update(id, user);

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "ACCOUNT_LOCKED",
        entityType: "USER",
        entityId: user.id,
        field: "status",
        oldValue: oldStatus,
        newValue: "LOCKED",
        reason,
      });

      return { user: toSafeUser(user) };
    });
  },

  async unlockUser(id: string, actingUser: User, reason: string): Promise<ApiResponse<{ user: User }>> {
    return Api.call(async () => {
      if (!can(actingUser, "user.manage")) {
        throw { code: "FORBIDDEN", message: "Access Denied: user.manage permission required." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory regulatory Reason must be provided." };
      }
      const user = await userRepo.getById(id);
      if (!user) throw { code: "NOT_FOUND", message: `User ${id} not found.` };

      const oldStatus = user.status;
      user.status = "ACTIVE";
      user.failedAttempts = 0;
      await userRepo.update(id, user);

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "ACCOUNT_UNLOCKED",
        entityType: "USER",
        entityId: user.id,
        field: "status",
        oldValue: oldStatus,
        newValue: "ACTIVE",
        reason,
      });

      return { user: toSafeUser(user) };
    });
  },

  async deactivateUser(id: string, actingUser: User, reason: string): Promise<ApiResponse<{ user: User }>> {
    return Api.call(async () => {
      if (!can(actingUser, "user.manage")) {
        throw { code: "FORBIDDEN", message: "Access Denied: user.manage permission required." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory regulatory Reason must be provided." };
      }
      const user = await userRepo.getById(id);
      if (!user) throw { code: "NOT_FOUND", message: `User ${id} not found.` };

      const oldStatus = user.status;
      user.status = "DEACTIVATED";
      await userRepo.update(id, user);

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "USER_MANAGEMENT",
        entityType: "USER",
        entityId: user.id,
        field: "status",
        oldValue: oldStatus,
        newValue: "DEACTIVATED",
        reason,
      });

      return { user: toSafeUser(user) };
    });
  },

  async reactivateUser(id: string, actingUser: User, reason: string): Promise<ApiResponse<{ user: User }>> {
    return Api.call(async () => {
      if (!can(actingUser, "user.manage")) {
        throw { code: "FORBIDDEN", message: "Access Denied: user.manage permission required." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory regulatory Reason must be provided." };
      }
      const user = await userRepo.getById(id);
      if (!user) throw { code: "NOT_FOUND", message: `User ${id} not found.` };

      const oldStatus = user.status;
      user.status = "ACTIVE";
      await userRepo.update(id, user);

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "USER_MANAGEMENT",
        entityType: "USER",
        entityId: user.id,
        field: "status",
        oldValue: oldStatus,
        newValue: "ACTIVE",
        reason,
      });

      return { user: toSafeUser(user) };
    });
  },

  async resetUserPassword(
    id: string,
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ temporaryPassword: string; user: User }>> {
    return Api.call(async () => {
      if (!can(actingUser, "user.manage")) {
        throw { code: "FORBIDDEN", message: "Access Denied: Only Administrator accounts can reset user credentials." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory regulatory Reason for password reset must be documented." };
      }
      const user = await userRepo.getById(id);
      if (!user) throw { code: "NOT_FOUND", message: `User ${id} not found.` };

      const temporaryPassword = `Temp#9${generateSalt(16)}`;
      const { hash, salt } = await hashPassword(temporaryPassword);

      user.passwordHash = hash;
      user.salt = salt;
      user.mustChangePassword = true;
      user.passwordChangedAt = TimeService.now();
      user.passwordHistory = [...(user.passwordHistory || []), hash];
      user.failedAttempts = 0;

      await userRepo.update(id, user);

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "PASSWORD_CHANGE",
        entityType: "CREDENTIAL",
        entityId: user.id,
        field: "passwordHash",
        oldValue: "[ENCRYPTED_PREVIOUS]",
        newValue: "[ENCRYPTED_TEMPORARY]",
        reason,
      });

      return { temporaryPassword, user: toSafeUser(user) };
    });
  },

  // --- Groups & Permissions Endpoints ---
  async getGroups(): Promise<ApiResponse<Group[]>> {
    return Api.call(async () => {
      return groupRepo.getAll();
    });
  },

  async createGroup(
    groupData: Partial<Group>,
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ group: Group }>> {
    return Api.call(async () => {
      if (!can(actingUser, "group.manage")) {
        throw { code: "FORBIDDEN", message: "Access Denied: group.manage permission required." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory regulatory Reason for Change must be provided." };
      }
      if (!groupData.name || !groupData.role) {
        throw { code: "VALIDATION_ERROR", message: "Group Name and Role Tier are required." };
      }

      const id = groupData.id || `group-${groupData.name.toLowerCase().replace(/[^a-z0-9]/g, "-")}`;
      const newGroup: Group = {
        id,
        name: groupData.name.trim(),
        role: groupData.role,
        permissions: groupData.permissions || [],
        active: groupData.active !== undefined ? groupData.active : true,
      };

      await groupRepo.add(newGroup);
      const allGroups = await groupRepo.getAll();
      await Storage.setItem("groups", allGroups);

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "ROLE_RIGHTS",
        entityType: "GROUP",
        entityId: newGroup.id,
        reason,
        newValue: newGroup,
      });

      return { group: newGroup };
    });
  },

  async updateGroup(
    id: string,
    updates: Partial<Group>,
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ group: Group }>> {
    return Api.call(async () => {
      if (!can(actingUser, "group.manage")) {
        throw { code: "FORBIDDEN", message: "Access Denied: group.manage permission required." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory regulatory Reason for Change must be provided." };
      }
      const group = await groupRepo.getById(id);
      if (!group) throw { code: "NOT_FOUND", message: `Group ${id} not found.` };

      const oldVal = { ...group };
      if (updates.name !== undefined) group.name = updates.name.trim();
      if (updates.role !== undefined) group.role = updates.role;
      if (updates.permissions !== undefined) group.permissions = updates.permissions;
      if (updates.active !== undefined) group.active = updates.active;

      await groupRepo.update(id, group);
      const allGroups = await groupRepo.getAll();
      await Storage.setItem("groups", allGroups);

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "ROLE_RIGHTS",
        entityType: "GROUP",
        entityId: group.id,
        oldValue: oldVal,
        newValue: group,
        reason,
      });

      return { group };
    });
  },

  async updateGroupPermissions(
    id: string,
    permissions: string[],
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ group: Group }>> {
    return Api.call(async () => {
      if (!can(actingUser, "group.manage")) {
        throw { code: "FORBIDDEN", message: "Access Denied: group.manage permission required." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory regulatory Reason for Change must be provided." };
      }
      const group = await groupRepo.getById(id);
      if (!group) throw { code: "NOT_FOUND", message: `Group ${id} not found.` };

      const oldPermissions = [...group.permissions];
      group.permissions = permissions;

      await groupRepo.update(id, group);
      const allGroups = await groupRepo.getAll();
      await Storage.setItem("groups", allGroups);

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "ROLE_RIGHTS",
        entityType: "GROUP",
        entityId: group.id,
        field: "permissions",
        oldValue: oldPermissions,
        newValue: permissions,
        reason,
      });

      return { group };
    });
  },

  // --- Audit Trail Endpoints (SPEC §9 & Phase 2) ---
  async getAuditLog(filters?: any, actingUser?: User): Promise<ApiResponse<AuditEntry[]>> {
    return Api.call(async () => {
      if (actingUser && !can(actingUser, "audit.view")) {
        throw { code: "FORBIDDEN", message: "Access Denied: 21 CFR Part 11 Audit Trail inspection requires audit.view permission." };
      }
      return AuditService.getEntries(filters);
    });
  },

  async getAuditRecord(entityId: string, actingUser?: User): Promise<ApiResponse<AuditEntry[]>> {
    return Api.call(async () => {
      if (actingUser && !can(actingUser, "audit.view")) {
        throw { code: "FORBIDDEN", message: "Access Denied: audit.view permission required." };
      }
      return AuditService.getRecordEntries(entityId);
    });
  },

  async verifyAuditChain(): Promise<ApiResponse<{ valid: boolean; totalEntries: number; tamperedSeq?: number; error?: string }>> {
    return Api.call(async () => {
      return AuditService.verifyChain();
    });
  },

  async corruptAuditRow(seqIndex?: number): Promise<ApiResponse<{ corruptedSeq: number }>> {
    return Api.call(async () => {
      return AuditService.corruptOneRow(seqIndex);
    });
  },

  async repairAuditChain(): Promise<ApiResponse<{ repaired: boolean }>> {
    return Api.call(async () => {
      await AuditService.repairChain();
      return { repaired: true };
    });
  },

  // --- Phase 5: Workflow, Hold Rules, Routing, & Config Endpoints (SPEC §9 & S22) ---
  async getWorkflowStages(): Promise<ApiResponse<WorkflowStage[]>> {
    return Api.call(async () => {
      const stages = (await Storage.getItem<WorkflowStage[]>("workflow_stages")) || [];
      return stages.sort((a, b) => a.order - b.order);
    });
  },

  async updateWorkflowStages(
    stages: WorkflowStage[],
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ stages: WorkflowStage[]; version: number }>> {
    return Api.call(async () => {
      if (!can(actingUser, "workflow.configure")) {
        throw { code: "FORBIDDEN", message: "Insufficient privileges to modify workflow stages (workflow.configure required)." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory Reason for Change (min 5 characters) must be provided." };
      }

      const validation = validateWorkflowStages(stages);
      if (!validation.valid) {
        throw { code: "VALIDATION_ERROR", message: validation.errors.join(" ") };
      }

      const oldStages = (await Storage.getItem<WorkflowStage[]>("workflow_stages")) || [];
      const currentVersion = (await Storage.getItem<number>("config_version_workflow", 1)) || 1;
      const nextVersion = currentVersion + 1;

      // Assign sorted orders
      const normalizedStages = stages.map((s, idx) => ({ ...s, order: idx + 1 }));

      await Storage.setItem("workflow_stages", normalizedStages);
      await Storage.setItem("config_version_workflow", nextVersion);

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "WORKFLOW_STAGES_UPDATED",
        entityType: "CONFIG",
        entityId: "WORKFLOW_STAGES",
        oldValue: oldStages,
        newValue: normalizedStages,
        reason: `${reason} (Bumped to v${nextVersion})`,
      });

      return { stages: normalizedStages, version: nextVersion };
    });
  },

  async getHoldRules(): Promise<ApiResponse<HoldRule[]>> {
    return Api.call(async () => {
      const rules = (await Storage.getItem<HoldRule[]>("hold_rules")) || [];
      return rules;
    });
  },

  async updateHoldRules(
    rules: HoldRule[],
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ rules: HoldRule[]; version: number }>> {
    return Api.call(async () => {
      if (!can(actingUser, "workflow.configure")) {
        throw { code: "FORBIDDEN", message: "Insufficient privileges to configure hold-time rules (workflow.configure required)." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory Reason for Change (min 5 characters) must be provided." };
      }

      const stages = (await Storage.getItem<WorkflowStage[]>("workflow_stages")) || [];
      const validation = validateHoldRules(rules, stages);
      if (!validation.valid) {
        throw { code: "VALIDATION_ERROR", message: validation.errors.join(" ") };
      }

      const oldRules = (await Storage.getItem<HoldRule[]>("hold_rules")) || [];
      const currentVersion = (await Storage.getItem<number>("config_version_hold_rules", 1)) || 1;
      const nextVersion = currentVersion + 1;

      await Storage.setItem("hold_rules", rules);
      await Storage.setItem("config_version_hold_rules", nextVersion);

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "HOLD_RULES_UPDATED",
        entityType: "CONFIG",
        entityId: "HOLD_RULES",
        oldValue: oldRules,
        newValue: rules,
        reason: `${reason} (Bumped to v${nextVersion})`,
      });

      return { rules, version: nextVersion };
    });
  },

  async getSignRoute(): Promise<ApiResponse<SignRoute>> {
    return Api.call(async () => {
      const route = (await Storage.getItem<SignRoute>("sign_route")) || { steps: [] };
      return route;
    });
  },

  async updateSignRoute(
    route: SignRoute,
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ route: SignRoute; version: number }>> {
    return Api.call(async () => {
      if (!can(actingUser, "workflow.configure")) {
        throw { code: "FORBIDDEN", message: "Insufficient privileges to configure signature routing." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory Reason for Change (min 5 characters) must be provided." };
      }

      const validation = validateSignRoute(route);
      if (!validation.valid) {
        throw { code: "VALIDATION_ERROR", message: validation.errors.join(" ") };
      }

      const oldRoute = await Storage.getItem<SignRoute>("sign_route");
      const currentVersion = (await Storage.getItem<number>("config_version_sign_route", 1)) || 1;
      const nextVersion = currentVersion + 1;

      await Storage.setItem("sign_route", route);
      await Storage.setItem("config_version_sign_route", nextVersion);

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "SIGN_ROUTE_UPDATED",
        entityType: "CONFIG",
        entityId: "SIGN_ROUTE",
        oldValue: oldRoute,
        newValue: route,
        reason: `${reason} (Bumped to v${nextVersion})`,
      });

      return { route, version: nextVersion };
    });
  },

  async getStorageDetailLevel(): Promise<ApiResponse<string>> {
    return Api.call(async () => {
      return (await Storage.getItem<string>("storage_detail_level")) || "cold_room_rack_pallet";
    });
  },

  async updateStorageDetailLevel(
    level: string,
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ level: string }>> {
    return Api.call(async () => {
      if (!can(actingUser, "workflow.configure")) {
        throw { code: "FORBIDDEN", message: "Insufficient privileges to configure storage detail level." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory Reason for Change (min 5 characters) must be provided." };
      }

      const oldLevel = await Storage.getItem<string>("storage_detail_level");
      await Storage.setItem("storage_detail_level", level);

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "STORAGE_DETAIL_UPDATED",
        entityType: "CONFIG",
        entityId: "STORAGE_DETAIL",
        oldValue: oldLevel,
        newValue: level,
        reason,
      });

      return { level };
    });
  },

  async getCompanyProfile(): Promise<
    ApiResponse<{
      companyName: string;
      divisionName: string;
      facilityCode: string;
      address: string;
    }>
  > {
    return Api.call(async () => {
      const terms = getAllTerms();
      const profile = (await Storage.getItem<any>("company_profile")) || {
        companyName: terms.companyName,
        divisionName: terms.divisionName,
        facilityCode: "FAC-BLR-01",
        address: "Plot 12-B, Cleanroom Park, Bangalore, KA, India",
      };
      return profile;
    });
  },

  async updateCompanyProfile(
    profile: {
      companyName: string;
      divisionName: string;
      facilityCode: string;
      address: string;
    },
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ profile: any }>> {
    return Api.call(async () => {
      if (!can(actingUser, "workflow.configure")) {
        throw { code: "FORBIDDEN", message: "Insufficient privileges to update company profile." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory Reason for Change (min 5 characters) must be provided." };
      }

      const oldProfile = await Storage.getItem<any>("company_profile");
      await Storage.setItem("company_profile", profile);

      // Keep terms dictionary in sync with company and division name
      setTerms({
        companyName: profile.companyName,
        divisionName: profile.divisionName,
      });

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "COMPANY_PROFILE_UPDATED",
        entityType: "CONFIG",
        entityId: "COMPANY_PROFILE",
        oldValue: oldProfile,
        newValue: profile,
        reason,
      });

      return { profile };
    });
  },

  // --- Configuration Export & Import (JSON) ---
  async exportFullConfig(): Promise<ApiResponse<any>> {
    return Api.call(async () => {
      const [
        terms,
        company,
        workflow,
        holdRules,
        signRoute,
        storageDetail,
        securityPolicy,
        barcodeFormats,
        departments,
        locations,
        racks,
        pallets,
      ] = await Promise.all([
        Storage.getItem("terms", getAllTerms()),
        Storage.getItem("company_profile", {
          companyName: "Company Pharmaceutical Limited",
          divisionName: "Biopharma Division",
          facilityCode: "FAC-BLR-01",
          address: "Plot 12-B, Cleanroom Park, Bangalore, KA, India",
        }),
        Storage.getItem("workflow_stages"),
        Storage.getItem("hold_rules"),
        Storage.getItem("sign_route"),
        Storage.getItem("storage_detail_level", "cold_room_rack_pallet"),
        Storage.getItem("security_policy"),
        Storage.getItem("barcode_formats"),
        deptRepo.getAll(),
        locRepo.getAll(),
        rackRepo.getAll(),
        palletRepo.getAll(),
      ]);

      const configExport = {
        app: "Product Tracking System (PTS) - Biopharma",
        version: "2.1.0",
        exportedAt: TimeService.now(),
        configuration: {
          terms,
          company,
          workflow,
          holdRules,
          signRoute,
          storageDetail,
          securityPolicy,
          barcodeFormats,
          masters: {
            departments,
            locations,
            racks,
            pallets,
          },
        },
      };

      return configExport;
    });
  },

  async importFullConfig(
    importData: any,
    actingUser: User,
    reason: string
  ): Promise<ApiResponse<{ imported: boolean; timestamp: string }>> {
    return Api.call(async () => {
      if (!can(actingUser, "workflow.configure")) {
        throw { code: "FORBIDDEN", message: "Insufficient privileges to import system configuration." };
      }
      if (!reason || reason.trim().length < 5) {
        throw { code: "VALIDATION_ERROR", message: "Mandatory Reason for Change (min 5 characters) must be provided." };
      }

      if (!importData || !importData.configuration) {
        throw { code: "INVALID_CONFIG", message: "Supplied JSON file does not contain a valid PTS configuration envelope." };
      }

      const conf = importData.configuration;

      // Validate stages & rules inside configuration if provided
      if (conf.workflow) {
        const vWorkflow = validateWorkflowStages(conf.workflow);
        if (!vWorkflow.valid) {
          throw { code: "VALIDATION_ERROR", message: `Invalid workflow stages in import: ${vWorkflow.errors.join(" ")}` };
        }
      }

      if (conf.holdRules && conf.workflow) {
        const vHold = validateHoldRules(conf.holdRules, conf.workflow);
        if (!vHold.valid) {
          throw { code: "VALIDATION_ERROR", message: `Invalid hold rules in import: ${vHold.errors.join(" ")}` };
        }
      }

      if (conf.signRoute) {
        const vRoute = validateSignRoute(conf.signRoute);
        if (!vRoute.valid) {
          throw { code: "VALIDATION_ERROR", message: `Invalid signature route in import: ${vRoute.errors.join(" ")}` };
        }
      }

      // Write imported configurations
      if (conf.terms) {
        setTerms(conf.terms);
        await Storage.setItem("terms", conf.terms);
      }
      if (conf.company) await Storage.setItem("company_profile", conf.company);
      if (conf.workflow) await Storage.setItem("workflow_stages", conf.workflow);
      if (conf.holdRules) await Storage.setItem("hold_rules", conf.holdRules);
      if (conf.signRoute) await Storage.setItem("sign_route", conf.signRoute);
      if (conf.storageDetail) await Storage.setItem("storage_detail_level", conf.storageDetail);
      if (conf.securityPolicy) await Storage.setItem("security_policy", conf.securityPolicy);
      if (conf.barcodeFormats) await Storage.setItem("barcode_formats", conf.barcodeFormats);

      if (conf.masters) {
        if (conf.masters.departments) await Storage.setItem("departments", conf.masters.departments);
        if (conf.masters.locations) await Storage.setItem("locations", conf.masters.locations);
        if (conf.masters.racks) await Storage.setItem("racks", conf.masters.racks);
        if (conf.masters.pallets) await Storage.setItem("pallets", conf.masters.pallets);
      }

      // Increment versions
      const curVersion = (await Storage.getItem<number>("config_version_overall", 1)) || 1;
      await Storage.setItem("config_version_overall", curVersion + 1);

      await AuditService.appendEntry({
        userId: actingUser.userId,
        fullName: actingUser.fullName,
        action: "CONFIG_IMPORTED",
        entityType: "CONFIG",
        entityId: "SYSTEM_CONFIG",
        reason: `${reason} (Imported schema version ${importData.version || "unknown"})`,
      });

      return { imported: true, timestamp: TimeService.now() };
    });
  },
};

export default mockApi;

