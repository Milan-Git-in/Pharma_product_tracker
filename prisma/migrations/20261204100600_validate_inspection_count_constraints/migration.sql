BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "ProductTray"
  VALIDATE CONSTRAINT "ProductTray_inspection_count_balance_check";

ALTER TABLE "MovementEvent"
  VALIDATE CONSTRAINT "MovementEvent_inspection_count_snapshot_check";

ALTER TABLE "MovementEvent"
  VALIDATE CONSTRAINT "MovementEvent_dilution_vial_count_check";

COMMIT;
