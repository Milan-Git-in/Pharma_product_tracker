-- itemKey uniqueness must be per-delivery, not global: the same binder/tray
-- can legitimately appear in a later shipment (e.g. returned goods reshipped).
-- The composite unique still prevents duplicate contents within one delivery.

-- DropIndex
DROP INDEX "DeliveryItem_deliveryId_idx";

-- DropIndex
DROP INDEX "DeliveryItem_itemKey_key";

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryItem_deliveryId_itemKey_key" ON "DeliveryItem"("deliveryId", "itemKey");
