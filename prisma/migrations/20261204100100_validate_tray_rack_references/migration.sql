BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "ProductTray"
  VALIDATE CONSTRAINT "ProductTray_rackId_fkey";

ALTER TABLE "MovementEvent"
  VALIDATE CONSTRAINT "MovementEvent_rackId_fkey";

COMMIT;
