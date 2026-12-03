BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "ProductTray"
  ADD COLUMN "rackId" TEXT;

ALTER TABLE "ProductTray"
  ADD CONSTRAINT "ProductTray_rackId_fkey"
  FOREIGN KEY ("rackId") REFERENCES "Rack"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "MovementEvent"
  ADD COLUMN "rackId" TEXT;

ALTER TABLE "MovementEvent"
  ADD CONSTRAINT "MovementEvent_rackId_fkey"
  FOREIGN KEY ("rackId") REFERENCES "Rack"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID;

COMMIT;
