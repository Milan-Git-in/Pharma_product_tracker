ALTER TABLE "IdempotencyKey"
  ADD COLUMN "expiresAt" TIMESTAMPTZ(3);

UPDATE "IdempotencyKey"
SET "expiresAt" = CURRENT_TIMESTAMP + INTERVAL '7 days'
WHERE "expiresAt" IS NULL;

ALTER TABLE "IdempotencyKey"
  ALTER COLUMN "expiresAt" SET NOT NULL;

CREATE INDEX "IdempotencyKey_expiresAt_idx"
  ON "IdempotencyKey"("expiresAt");
