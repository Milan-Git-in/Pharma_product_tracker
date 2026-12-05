-- CreateEnum
CREATE TYPE "AqlOutcome" AS ENUM ('PASS', 'FAIL');

-- CreateTable
CREATE TABLE "AqlCheck" (
    "id" TEXT NOT NULL,
    "binderId" TEXT NOT NULL,
    "outcome" "AqlOutcome" NOT NULL,
    "sampledTrayIds" JSONB,
    "remarks" TEXT,
    "traySnapshot" JSONB,
    "signedBy" VARCHAR(255) NOT NULL,
    "signedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" TIMESTAMPTZ(3),
    "undoneBy" VARCHAR(255),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AqlCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AqlCheck_binderId_createdAt_idx" ON "AqlCheck"("binderId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "AqlCheck" ADD CONSTRAINT "AqlCheck_binderId_fkey" FOREIGN KEY ("binderId") REFERENCES "Binder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AqlCheck" ADD CONSTRAINT "AqlCheck_signedBy_fkey" FOREIGN KEY ("signedBy") REFERENCES "AppUser"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AqlCheck" ADD CONSTRAINT "AqlCheck_undoneBy_fkey" FOREIGN KEY ("undoneBy") REFERENCES "AppUser"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;
