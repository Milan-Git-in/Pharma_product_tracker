BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "ProductTray"
  ADD COLUMN "inspectedVialCount" INTEGER,
  ADD COLUMN "uninspectedVialCount" INTEGER,
  ADD CONSTRAINT "ProductTray_inspection_count_balance_check"
    CHECK (
      ("inspectedVialCount" IS NULL AND "uninspectedVialCount" IS NULL)
      OR (
        "inspectedVialCount" IS NOT NULL
        AND "uninspectedVialCount" IS NOT NULL
        AND "inspectedVialCount" >= 0
        AND "uninspectedVialCount" >= 0
        AND "quantity" IS NOT NULL
        AND "inspectedVialCount" + "uninspectedVialCount" = "quantity"
        AND "inspectionStatus" IS NOT NULL
        AND "inspectionStatus" = CASE
          WHEN "inspectedVialCount" = 0 THEN 'UNINSPECTED'::"TrayInspectionStatus"
          WHEN "uninspectedVialCount" = 0 THEN 'INSPECTED'::"TrayInspectionStatus"
          ELSE 'PARTIALLY_INSPECTED'::"TrayInspectionStatus"
        END
      )
    ) NOT VALID;

ALTER TABLE "MovementEvent"
  ADD COLUMN "quantitySnapshot" DECIMAL(18, 3),
  ADD COLUMN "inspectedVialCountSnapshot" INTEGER,
  ADD COLUMN "uninspectedVialCountSnapshot" INTEGER,
  ADD COLUMN "inspectionStatusSnapshot" "TrayInspectionStatus",
  ADD COLUMN "dilutionVialCount" INTEGER,
  ADD CONSTRAINT "MovementEvent_inspection_count_snapshot_check"
    CHECK (
      (
        "inspectedVialCountSnapshot" IS NULL
        AND "uninspectedVialCountSnapshot" IS NULL
      )
      OR (
        "inspectedVialCountSnapshot" IS NOT NULL
        AND "uninspectedVialCountSnapshot" IS NOT NULL
        AND "inspectedVialCountSnapshot" >= 0
        AND "uninspectedVialCountSnapshot" >= 0
        AND "quantitySnapshot" IS NOT NULL
        AND "inspectedVialCountSnapshot" + "uninspectedVialCountSnapshot" = "quantitySnapshot"
        AND "inspectionStatusSnapshot" IS NOT NULL
        AND "inspectionStatusSnapshot" = CASE
          WHEN "inspectedVialCountSnapshot" = 0 THEN 'UNINSPECTED'::"TrayInspectionStatus"
          WHEN "uninspectedVialCountSnapshot" = 0 THEN 'INSPECTED'::"TrayInspectionStatus"
          ELSE 'PARTIALLY_INSPECTED'::"TrayInspectionStatus"
        END
      )
    ) NOT VALID,
  ADD CONSTRAINT "MovementEvent_dilution_vial_count_check"
    CHECK ("dilutionVialCount" IS NULL OR "dilutionVialCount" >= 0) NOT VALID;

COMMIT;
