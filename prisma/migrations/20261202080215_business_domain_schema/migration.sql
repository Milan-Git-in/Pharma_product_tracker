-- CreateEnum
CREATE TYPE "AppRole" AS ENUM ('ADMIN', 'INITIATOR', 'HOD', 'QA');

-- CreateEnum
CREATE TYPE "AppUserStatus" AS ENUM ('ACTIVE', 'LOCKED', 'DISABLED', 'DEACTIVATED');

-- CreateEnum
CREATE TYPE "ESignMeaning" AS ENUM ('INITIATOR', 'REVIEW', 'APPROVAL');

-- CreateEnum
CREATE TYPE "LocationType" AS ENUM ('COLD_ROOM', 'AREA');

-- CreateEnum
CREATE TYPE "WorkflowStageKind" AS ENUM ('START', 'STORAGE', 'PROCESS', 'END');

-- CreateEnum
CREATE TYPE "MovementEventType" AS ENUM ('RECEIVED', 'LOAD', 'UNLOAD', 'TRANSFER', 'STAGE_ENTER', 'STAGE_EXIT');

-- CreateEnum
CREATE TYPE "BarcodeEntity" AS ENUM ('LOCATION', 'RACK', 'RACK_ROW', 'PALLET', 'BINDER', 'TRAY');

-- CreateEnum
CREATE TYPE "BarcodeFormatEntity" AS ENUM ('RACK', 'PALLET', 'BINDER');

-- CreateEnum
CREATE TYPE "BarcodeSymbology" AS ENUM ('CODE128', 'QR');

-- CreateEnum
CREATE TYPE "TrayInspectionStatus" AS ENUM ('INSPECTED', 'UNINSPECTED');

-- CreateEnum
CREATE TYPE "BarcodeSegmentType" AS ENUM ('LITERAL', 'LOCATION_CODE', 'YEAR2', 'YEAR4', 'SEQ', 'DEPT_CODE');

-- CreateTable
CREATE TABLE "Department" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(100) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppUser" (
    "id" TEXT NOT NULL,
    "userId" VARCHAR(255) NOT NULL,
    "userIdCanonical" VARCHAR(255) NOT NULL,
    "fullName" VARCHAR(255) NOT NULL,
    "departmentId" TEXT NOT NULL,
    "status" "AppUserStatus" NOT NULL DEFAULT 'ACTIVE',
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(3),
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
    "passwordHash" TEXT NOT NULL,
    "passwordChangedAt" TIMESTAMPTZ(3),
    "lastLoginAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AppUser_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppGroup" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "role" "AppRole" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "AppGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserGroup" (
    "userId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "assignedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserGroup_pkey" PRIMARY KEY ("userId","groupId")
);

-- CreateTable
CREATE TABLE "GroupPermission" (
    "groupId" TEXT NOT NULL,
    "permission" VARCHAR(255) NOT NULL,

    CONSTRAINT "GroupPermission_pkey" PRIMARY KEY ("groupId","permission")
);

-- CreateTable
CREATE TABLE "UserESignMeaning" (
    "userId" TEXT NOT NULL,
    "meaning" "ESignMeaning" NOT NULL,

    CONSTRAINT "UserESignMeaning_pkey" PRIMARY KEY ("userId","meaning")
);

-- CreateTable
CREATE TABLE "UserPasswordHistory" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserPasswordHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "AuthSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Location" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(100) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "type" "LocationType" NOT NULL,
    "departmentId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "peakCrateCount" INTEGER,

    CONSTRAINT "Location_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Equipment" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(100) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "locationId" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Equipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Rack" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(100) NOT NULL,
    "coldRoomId" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Rack_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RackRow" (
    "id" TEXT NOT NULL,
    "rackId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "code" VARCHAR(100) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "RackRow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Pallet" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(100) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "rackId" TEXT,
    "rowId" TEXT,
    "locationId" TEXT,

    CONSTRAINT "Pallet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Binder" (
    "id" TEXT NOT NULL,
    "productName" VARCHAR(255) NOT NULL,
    "strength" VARCHAR(255) NOT NULL,
    "productCode" VARCHAR(100),
    "lotNo" VARCHAR(255) NOT NULL,
    "lotNoCanonical" VARCHAR(255) NOT NULL,
    "batchNo" VARCHAR(255) NOT NULL,
    "batchNoCanonical" VARCHAR(255) NOT NULL,
    "batchSize" VARCHAR(100),
    "trayCount" INTEGER,
    "departmentId" TEXT NOT NULL,
    "receivedFromFillingAt" TIMESTAMPTZ(3) NOT NULL,
    "stageId" TEXT NOT NULL,
    "locationId" TEXT,
    "equipmentId" TEXT,
    "coldRoomId" TEXT,
    "rackId" TEXT,
    "palletId" TEXT,
    "areaId" TEXT,
    "createdBy" VARCHAR(255) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "locked" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Binder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductTray" (
    "id" TEXT NOT NULL,
    "binderId" TEXT NOT NULL,
    "trayNumber" INTEGER NOT NULL,
    "quantity" DECIMAL(18,3),
    "creationDate" TIMESTAMPTZ(3),
    "expirationDate" TIMESTAMPTZ(3),
    "inspectionStatus" "TrayInspectionStatus",
    "palletId" TEXT,
    "stageId" TEXT NOT NULL,
    "locationId" TEXT,
    "equipmentId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "locked" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ProductTray_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MovementEvent" (
    "id" TEXT NOT NULL,
    "binderId" TEXT NOT NULL,
    "trayId" TEXT,
    "type" "MovementEventType" NOT NULL,
    "stageId" TEXT,
    "fromSnapshot" TEXT,
    "toSnapshot" TEXT,
    "locationId" TEXT,
    "locationName" VARCHAR(255),
    "equipmentId" TEXT,
    "remarks" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorUserId" VARCHAR(255) NOT NULL,
    "durationMs" BIGINT,

    CONSTRAINT "MovementEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ColdRoomExcursion" (
    "id" TEXT NOT NULL,
    "trayId" TEXT NOT NULL,
    "startEventId" TEXT NOT NULL,
    "endEventId" TEXT,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "endedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ColdRoomExcursion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowStage" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "kind" "WorkflowStageKind" NOT NULL,
    "order" INTEGER NOT NULL,
    "remarksRequired" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "retiredAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "WorkflowStage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowTransition" (
    "fromStageId" TEXT NOT NULL,
    "toStageId" TEXT NOT NULL,

    CONSTRAINT "WorkflowTransition_pkey" PRIMARY KEY ("fromStageId","toStageId")
);

-- CreateTable
CREATE TABLE "WorkflowStageRole" (
    "stageId" TEXT NOT NULL,
    "role" "AppRole" NOT NULL,

    CONSTRAINT "WorkflowStageRole_pkey" PRIMARY KEY ("stageId","role")
);

-- CreateTable
CREATE TABLE "HoldRule" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "startTrigger" VARCHAR(255) NOT NULL,
    "stopTrigger" VARCHAR(255) NOT NULL,
    "startStageId" TEXT,
    "stopStageId" TEXT,
    "limitMinutes" INTEGER NOT NULL,
    "warnAtPercent" INTEGER NOT NULL,
    "productFilter" VARCHAR(255),
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "HoldRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignRouteStep" (
    "routeVersion" INTEGER NOT NULL DEFAULT 1,
    "order" INTEGER NOT NULL,
    "meaning" "ESignMeaning" NOT NULL,
    "role" "AppRole" NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "SignRouteStep_pkey" PRIMARY KEY ("routeVersion","order")
);

-- CreateTable
CREATE TABLE "Signature" (
    "id" TEXT NOT NULL,
    "binderId" TEXT NOT NULL,
    "meaning" "ESignMeaning" NOT NULL,
    "signerUserId" VARCHAR(255) NOT NULL,
    "signerFullName" VARCHAR(255) NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "routeVersion" INTEGER,
    "routeStepOrder" INTEGER,

    CONSTRAINT "Signature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BarcodeAllocation" (
    "barcode" VARCHAR(255) NOT NULL,
    "canonicalBarcode" VARCHAR(255) NOT NULL,
    "entityType" "BarcodeEntity" NOT NULL,
    "entityId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BarcodeAllocation_pkey" PRIMARY KEY ("entityType","entityId")
);

-- CreateTable
CREATE TABLE "BarcodeFormat" (
    "id" TEXT NOT NULL,
    "entity" "BarcodeFormatEntity" NOT NULL,
    "symbology" "BarcodeSymbology" NOT NULL,
    "separator" VARCHAR(16) NOT NULL,
    "seqStart" INTEGER NOT NULL,
    "checkDigit" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "BarcodeFormat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BarcodeFormatSegment" (
    "formatId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "type" "BarcodeSegmentType" NOT NULL,
    "value" VARCHAR(255),
    "pad" INTEGER,

    CONSTRAINT "BarcodeFormatSegment_pkey" PRIMARY KEY ("formatId","order")
);

-- CreateTable
CREATE TABLE "BarcodeCounter" (
    "formatId" TEXT NOT NULL,
    "scopeKey" VARCHAR(255) NOT NULL DEFAULT '',
    "nextValue" BIGINT NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "BarcodeCounter_pkey" PRIMARY KEY ("formatId","scopeKey")
);

-- CreateTable
CREATE TABLE "SystemConfig" (
    "key" VARCHAR(255) NOT NULL,
    "value" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedByUserId" VARCHAR(255),

    CONSTRAINT "SystemConfig_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "AuditEntry" (
    "seq" BIGSERIAL NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorUserId" VARCHAR(255) NOT NULL,
    "actorFullName" VARCHAR(255) NOT NULL,
    "action" VARCHAR(255) NOT NULL,
    "entityType" VARCHAR(100) NOT NULL,
    "entityId" TEXT NOT NULL,
    "field" VARCHAR(255),
    "oldValue" JSONB,
    "newValue" JSONB,
    "reason" TEXT,
    "productSnapshot" VARCHAR(255),
    "lotNoSnapshot" VARCHAR(255),
    "batchNoSnapshot" VARCHAR(255),
    "hashVersion" INTEGER NOT NULL DEFAULT 1,
    "previousHash" CHAR(64) NOT NULL,
    "hash" CHAR(64) NOT NULL,

    CONSTRAINT "AuditEntry_pkey" PRIMARY KEY ("seq")
);

-- CreateTable
CREATE TABLE "AuditChainHead" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "currentSeq" BIGINT NOT NULL DEFAULT 0,
    "lastEntrySeq" BIGINT,
    "currentHash" CHAR(64) NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AuditChainHead_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Department_code_key" ON "Department"("code");

-- CreateIndex
CREATE UNIQUE INDEX "AppUser_userId_key" ON "AppUser"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "AppUser_userIdCanonical_key" ON "AppUser"("userIdCanonical");

-- CreateIndex
CREATE INDEX "AppUser_departmentId_status_idx" ON "AppUser"("departmentId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AppGroup_name_key" ON "AppGroup"("name");

-- CreateIndex
CREATE INDEX "UserGroup_groupId_userId_idx" ON "UserGroup"("groupId", "userId");

-- CreateIndex
CREATE INDEX "UserPasswordHistory_userId_createdAt_idx" ON "UserPasswordHistory"("userId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "AuthSession_tokenHash_key" ON "AuthSession"("tokenHash");

-- CreateIndex
CREATE INDEX "AuthSession_userId_expiresAt_idx" ON "AuthSession"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "AuthSession_expiresAt_idx" ON "AuthSession"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Location_code_key" ON "Location"("code");

-- CreateIndex
CREATE INDEX "Location_type_active_idx" ON "Location"("type", "active");

-- CreateIndex
CREATE INDEX "Location_departmentId_idx" ON "Location"("departmentId");

-- CreateIndex
CREATE UNIQUE INDEX "Equipment_code_key" ON "Equipment"("code");

-- CreateIndex
CREATE INDEX "Equipment_locationId_active_idx" ON "Equipment"("locationId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "Rack_code_key" ON "Rack"("code");

-- CreateIndex
CREATE INDEX "Rack_coldRoomId_active_idx" ON "Rack"("coldRoomId", "active");

-- CreateIndex
CREATE INDEX "RackRow_rackId_active_idx" ON "RackRow"("rackId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "RackRow_rackId_rowNumber_key" ON "RackRow"("rackId", "rowNumber");

-- CreateIndex
CREATE UNIQUE INDEX "RackRow_rackId_code_key" ON "RackRow"("rackId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "Pallet_code_key" ON "Pallet"("code");

-- CreateIndex
CREATE INDEX "Pallet_rackId_idx" ON "Pallet"("rackId");

-- CreateIndex
CREATE INDEX "Pallet_rowId_idx" ON "Pallet"("rowId");

-- CreateIndex
CREATE INDEX "Pallet_locationId_idx" ON "Pallet"("locationId");

-- CreateIndex
CREATE INDEX "Pallet_active_code_idx" ON "Pallet"("active", "code");

-- CreateIndex
CREATE UNIQUE INDEX "Binder_lotNoCanonical_key" ON "Binder"("lotNoCanonical");

-- CreateIndex
CREATE UNIQUE INDEX "Binder_batchNoCanonical_key" ON "Binder"("batchNoCanonical");

-- CreateIndex
CREATE INDEX "Binder_departmentId_createdAt_id_idx" ON "Binder"("departmentId", "createdAt" DESC, "id");

-- CreateIndex
CREATE INDEX "Binder_stageId_updatedAt_id_idx" ON "Binder"("stageId", "updatedAt" DESC, "id");

-- CreateIndex
CREATE INDEX "Binder_locationId_idx" ON "Binder"("locationId");

-- CreateIndex
CREATE INDEX "Binder_coldRoomId_idx" ON "Binder"("coldRoomId");

-- CreateIndex
CREATE INDEX "Binder_rackId_idx" ON "Binder"("rackId");

-- CreateIndex
CREATE INDEX "Binder_palletId_idx" ON "Binder"("palletId");

-- CreateIndex
CREATE INDEX "Binder_areaId_idx" ON "Binder"("areaId");

-- CreateIndex
CREATE INDEX "Binder_equipmentId_idx" ON "Binder"("equipmentId");

-- CreateIndex
CREATE INDEX "Binder_createdBy_idx" ON "Binder"("createdBy");

-- CreateIndex
CREATE INDEX "ProductTray_binderId_stageId_idx" ON "ProductTray"("binderId", "stageId");

-- CreateIndex
CREATE INDEX "ProductTray_stageId_updatedAt_id_idx" ON "ProductTray"("stageId", "updatedAt" DESC, "id");

-- CreateIndex
CREATE INDEX "ProductTray_palletId_idx" ON "ProductTray"("palletId");

-- CreateIndex
CREATE INDEX "ProductTray_locationId_idx" ON "ProductTray"("locationId");

-- CreateIndex
CREATE INDEX "ProductTray_equipmentId_idx" ON "ProductTray"("equipmentId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductTray_binderId_trayNumber_key" ON "ProductTray"("binderId", "trayNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ProductTray_id_binderId_key" ON "ProductTray"("id", "binderId");

-- CreateIndex
CREATE INDEX "MovementEvent_binderId_at_id_idx" ON "MovementEvent"("binderId", "at" DESC, "id");

-- CreateIndex
CREATE INDEX "MovementEvent_trayId_at_id_idx" ON "MovementEvent"("trayId", "at" DESC, "id");

-- CreateIndex
CREATE INDEX "MovementEvent_stageId_at_idx" ON "MovementEvent"("stageId", "at" DESC);

-- CreateIndex
CREATE INDEX "MovementEvent_actorUserId_at_idx" ON "MovementEvent"("actorUserId", "at" DESC);

-- CreateIndex
CREATE INDEX "MovementEvent_locationId_at_idx" ON "MovementEvent"("locationId", "at" DESC);

-- CreateIndex
CREATE INDEX "MovementEvent_equipmentId_at_idx" ON "MovementEvent"("equipmentId", "at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "ColdRoomExcursion_startEventId_key" ON "ColdRoomExcursion"("startEventId");

-- CreateIndex
CREATE UNIQUE INDEX "ColdRoomExcursion_endEventId_key" ON "ColdRoomExcursion"("endEventId");

-- CreateIndex
CREATE INDEX "ColdRoomExcursion_trayId_startedAt_idx" ON "ColdRoomExcursion"("trayId", "startedAt");

-- CreateIndex
CREATE INDEX "ColdRoomExcursion_endedAt_idx" ON "ColdRoomExcursion"("endedAt");

-- CreateIndex
CREATE INDEX "WorkflowStage_active_order_idx" ON "WorkflowStage"("active", "order");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowStage_version_order_key" ON "WorkflowStage"("version", "order");

-- CreateIndex
CREATE INDEX "WorkflowTransition_toStageId_idx" ON "WorkflowTransition"("toStageId");

-- CreateIndex
CREATE INDEX "HoldRule_active_idx" ON "HoldRule"("active");

-- CreateIndex
CREATE INDEX "HoldRule_startStageId_idx" ON "HoldRule"("startStageId");

-- CreateIndex
CREATE INDEX "HoldRule_stopStageId_idx" ON "HoldRule"("stopStageId");

-- CreateIndex
CREATE INDEX "Signature_binderId_at_idx" ON "Signature"("binderId", "at");

-- CreateIndex
CREATE INDEX "Signature_signerUserId_at_idx" ON "Signature"("signerUserId", "at");

-- CreateIndex
CREATE INDEX "Signature_routeVersion_routeStepOrder_idx" ON "Signature"("routeVersion", "routeStepOrder");

-- CreateIndex
CREATE UNIQUE INDEX "BarcodeAllocation_canonicalBarcode_key" ON "BarcodeAllocation"("canonicalBarcode");

-- CreateIndex
CREATE UNIQUE INDEX "BarcodeFormat_entity_key" ON "BarcodeFormat"("entity");

-- CreateIndex
CREATE INDEX "SystemConfig_updatedByUserId_updatedAt_idx" ON "SystemConfig"("updatedByUserId", "updatedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "AuditEntry_hash_key" ON "AuditEntry"("hash");

-- CreateIndex
CREATE INDEX "AuditEntry_entityType_entityId_seq_idx" ON "AuditEntry"("entityType", "entityId", "seq");

-- CreateIndex
CREATE INDEX "AuditEntry_at_seq_idx" ON "AuditEntry"("at" DESC, "seq");

-- CreateIndex
CREATE INDEX "AuditEntry_actorUserId_seq_idx" ON "AuditEntry"("actorUserId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "AuditChainHead_lastEntrySeq_key" ON "AuditChainHead"("lastEntrySeq");

-- AddForeignKey
ALTER TABLE "AppUser" ADD CONSTRAINT "AppUser_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserGroup" ADD CONSTRAINT "UserGroup_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserGroup" ADD CONSTRAINT "UserGroup_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "AppGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupPermission" ADD CONSTRAINT "GroupPermission_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "AppGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserESignMeaning" ADD CONSTRAINT "UserESignMeaning_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPasswordHistory" ADD CONSTRAINT "UserPasswordHistory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Location" ADD CONSTRAINT "Location_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rack" ADD CONSTRAINT "Rack_coldRoomId_fkey" FOREIGN KEY ("coldRoomId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RackRow" ADD CONSTRAINT "RackRow_rackId_fkey" FOREIGN KEY ("rackId") REFERENCES "Rack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pallet" ADD CONSTRAINT "Pallet_rackId_fkey" FOREIGN KEY ("rackId") REFERENCES "Rack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pallet" ADD CONSTRAINT "Pallet_rowId_fkey" FOREIGN KEY ("rowId") REFERENCES "RackRow"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pallet" ADD CONSTRAINT "Pallet_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Binder" ADD CONSTRAINT "Binder_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Binder" ADD CONSTRAINT "Binder_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "WorkflowStage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Binder" ADD CONSTRAINT "Binder_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Binder" ADD CONSTRAINT "Binder_coldRoomId_fkey" FOREIGN KEY ("coldRoomId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Binder" ADD CONSTRAINT "Binder_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Binder" ADD CONSTRAINT "Binder_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Binder" ADD CONSTRAINT "Binder_rackId_fkey" FOREIGN KEY ("rackId") REFERENCES "Rack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Binder" ADD CONSTRAINT "Binder_palletId_fkey" FOREIGN KEY ("palletId") REFERENCES "Pallet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Binder" ADD CONSTRAINT "Binder_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "AppUser"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductTray" ADD CONSTRAINT "ProductTray_binderId_fkey" FOREIGN KEY ("binderId") REFERENCES "Binder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductTray" ADD CONSTRAINT "ProductTray_palletId_fkey" FOREIGN KEY ("palletId") REFERENCES "Pallet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductTray" ADD CONSTRAINT "ProductTray_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "WorkflowStage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductTray" ADD CONSTRAINT "ProductTray_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductTray" ADD CONSTRAINT "ProductTray_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovementEvent" ADD CONSTRAINT "MovementEvent_binderId_fkey" FOREIGN KEY ("binderId") REFERENCES "Binder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovementEvent" ADD CONSTRAINT "MovementEvent_trayId_binderId_fkey" FOREIGN KEY ("trayId", "binderId") REFERENCES "ProductTray"("id", "binderId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovementEvent" ADD CONSTRAINT "MovementEvent_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "WorkflowStage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovementEvent" ADD CONSTRAINT "MovementEvent_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovementEvent" ADD CONSTRAINT "MovementEvent_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovementEvent" ADD CONSTRAINT "MovementEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "AppUser"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ColdRoomExcursion" ADD CONSTRAINT "ColdRoomExcursion_trayId_fkey" FOREIGN KEY ("trayId") REFERENCES "ProductTray"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ColdRoomExcursion" ADD CONSTRAINT "ColdRoomExcursion_startEventId_fkey" FOREIGN KEY ("startEventId") REFERENCES "MovementEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ColdRoomExcursion" ADD CONSTRAINT "ColdRoomExcursion_endEventId_fkey" FOREIGN KEY ("endEventId") REFERENCES "MovementEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowTransition" ADD CONSTRAINT "WorkflowTransition_fromStageId_fkey" FOREIGN KEY ("fromStageId") REFERENCES "WorkflowStage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowTransition" ADD CONSTRAINT "WorkflowTransition_toStageId_fkey" FOREIGN KEY ("toStageId") REFERENCES "WorkflowStage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowStageRole" ADD CONSTRAINT "WorkflowStageRole_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "WorkflowStage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HoldRule" ADD CONSTRAINT "HoldRule_startStageId_fkey" FOREIGN KEY ("startStageId") REFERENCES "WorkflowStage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HoldRule" ADD CONSTRAINT "HoldRule_stopStageId_fkey" FOREIGN KEY ("stopStageId") REFERENCES "WorkflowStage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Signature" ADD CONSTRAINT "Signature_binderId_fkey" FOREIGN KEY ("binderId") REFERENCES "Binder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Signature" ADD CONSTRAINT "Signature_signerUserId_fkey" FOREIGN KEY ("signerUserId") REFERENCES "AppUser"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Signature" ADD CONSTRAINT "Signature_routeVersion_routeStepOrder_fkey" FOREIGN KEY ("routeVersion", "routeStepOrder") REFERENCES "SignRouteStep"("routeVersion", "order") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BarcodeFormatSegment" ADD CONSTRAINT "BarcodeFormatSegment_formatId_fkey" FOREIGN KEY ("formatId") REFERENCES "BarcodeFormat"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BarcodeCounter" ADD CONSTRAINT "BarcodeCounter_formatId_fkey" FOREIGN KEY ("formatId") REFERENCES "BarcodeFormat"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SystemConfig" ADD CONSTRAINT "SystemConfig_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "AppUser"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEntry" ADD CONSTRAINT "AuditEntry_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "AppUser"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditChainHead" ADD CONSTRAINT "AuditChainHead_lastEntrySeq_fkey" FOREIGN KEY ("lastEntrySeq") REFERENCES "AuditEntry"("seq") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Check constraints not expressible in the Prisma 6.19 schema.
ALTER TABLE "AppUser"
  ADD CONSTRAINT "AppUser_userIdCanonical_matches_userId_check"
    CHECK ("userIdCanonical" = lower(btrim("userId"))),
  ADD CONSTRAINT "AppUser_failedAttempts_nonnegative_check"
    CHECK ("failedAttempts" >= 0);

ALTER TABLE "Binder"
  ADD CONSTRAINT "Binder_lotNoCanonical_matches_lotNo_check"
    CHECK ("lotNoCanonical" = lower(btrim("lotNo"))),
  ADD CONSTRAINT "Binder_batchNoCanonical_matches_batchNo_check"
    CHECK ("batchNoCanonical" = lower(btrim("batchNo"))),
  ADD CONSTRAINT "Binder_trayCount_positive_check"
    CHECK ("trayCount" IS NULL OR "trayCount" > 0),
  ADD CONSTRAINT "Binder_version_nonnegative_check"
    CHECK ("version" >= 0);

ALTER TABLE "BarcodeAllocation"
  ADD CONSTRAINT "BarcodeAllocation_barcode_nonempty_check"
    CHECK (btrim("barcode") <> ''),
  ADD CONSTRAINT "BarcodeAllocation_canonical_matches_barcode_check"
    CHECK ("canonicalBarcode" = lower(btrim("barcode")));

ALTER TABLE "ProductTray"
  ADD CONSTRAINT "ProductTray_trayNumber_positive_check"
    CHECK ("trayNumber" > 0),
  ADD CONSTRAINT "ProductTray_version_nonnegative_check"
    CHECK ("version" >= 0);

ALTER TABLE "MovementEvent"
  ADD CONSTRAINT "MovementEvent_durationMs_nonnegative_check"
    CHECK ("durationMs" IS NULL OR "durationMs" >= 0);

ALTER TABLE "ColdRoomExcursion"
  ADD CONSTRAINT "ColdRoomExcursion_endedAt_after_startedAt_check"
    CHECK ("endedAt" IS NULL OR "endedAt" >= "startedAt");

ALTER TABLE "WorkflowStage"
  ADD CONSTRAINT "WorkflowStage_order_version_positive_check"
    CHECK ("order" > 0 AND "version" > 0);

ALTER TABLE "HoldRule"
  ADD CONSTRAINT "HoldRule_limit_warnRange_check"
    CHECK ("limitMinutes" > 0 AND "warnAtPercent" BETWEEN 1 AND 99);

ALTER TABLE "BarcodeCounter"
  ADD CONSTRAINT "BarcodeCounter_nextValue_positive_check"
    CHECK ("nextValue" > 0);

ALTER TABLE "AuditChainHead"
  ADD CONSTRAINT "AuditChainHead_singleton_check"
    CHECK ("id" = 1),
  ADD CONSTRAINT "AuditChainHead_sequence_matches_entry_check"
    CHECK ("currentSeq" = COALESCE("lastEntrySeq", 0));

ALTER TABLE "Signature"
  ADD CONSTRAINT "Signature_routeStep_fields_paired_check"
    CHECK (("routeVersion" IS NULL) = ("routeStepOrder" IS NULL));
