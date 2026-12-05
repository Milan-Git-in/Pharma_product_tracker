-- CreateTable
CREATE TABLE "AlertAck" (
    "clockKey" VARCHAR(512) NOT NULL,
    "trayId" TEXT NOT NULL,
    "binderId" TEXT NOT NULL,
    "ruleId" VARCHAR(255) NOT NULL,
    "level" VARCHAR(16) NOT NULL,
    "ackBy" VARCHAR(255) NOT NULL,
    "ackAt" TIMESTAMPTZ(3) NOT NULL,
    "ackRemarks" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AlertAck_pkey" PRIMARY KEY ("clockKey")
);

-- CreateTable
CREATE TABLE "BackupSnapshot" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "type" VARCHAR(16) NOT NULL,
    "counts" JSONB NOT NULL,
    "checksum" CHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "createdByUserId" VARCHAR(255),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BackupSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AlertAck_trayId_idx" ON "AlertAck"("trayId");

-- CreateIndex
CREATE INDEX "AlertAck_binderId_idx" ON "AlertAck"("binderId");

-- CreateIndex
CREATE INDEX "BackupSnapshot_at_idx" ON "BackupSnapshot"("at" DESC);
