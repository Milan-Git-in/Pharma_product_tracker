-- CreateTable
CREATE TABLE "IdempotencyKey" (
    "key" VARCHAR(255) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 0,
    "response" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IdempotencyKey_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "AcidAccount" (
    "id" SERIAL NOT NULL,
    "balance" DECIMAL(18,2) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AcidAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AcidTransfer" (
    "id" SERIAL NOT NULL,
    "requestId" VARCHAR(255) NOT NULL,
    "fromId" INTEGER NOT NULL,
    "toId" INTEGER NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AcidTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AcidLedger" (
    "id" SERIAL NOT NULL,
    "transferId" INTEGER NOT NULL,
    "accountId" INTEGER NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AcidLedger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AcidCrashRecord" (
    "id" BIGSERIAL NOT NULL,
    "transactionId" UUID NOT NULL,
    "part" VARCHAR(8) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AcidCrashRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AcidTransfer_requestId_key" ON "AcidTransfer"("requestId");

-- CreateIndex
CREATE INDEX "AcidTransfer_fromId_idx" ON "AcidTransfer"("fromId");

-- CreateIndex
CREATE INDEX "AcidTransfer_toId_idx" ON "AcidTransfer"("toId");

-- CreateIndex
CREATE INDEX "AcidLedger_transferId_idx" ON "AcidLedger"("transferId");

-- CreateIndex
CREATE INDEX "AcidLedger_accountId_idx" ON "AcidLedger"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "AcidCrashRecord_transactionId_part_key" ON "AcidCrashRecord"("transactionId", "part");

-- AddForeignKey
ALTER TABLE "AcidTransfer" ADD CONSTRAINT "AcidTransfer_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "AcidAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AcidTransfer" ADD CONSTRAINT "AcidTransfer_toId_fkey" FOREIGN KEY ("toId") REFERENCES "AcidAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AcidLedger" ADD CONSTRAINT "AcidLedger_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "AcidTransfer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AcidLedger" ADD CONSTRAINT "AcidLedger_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "AcidAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
