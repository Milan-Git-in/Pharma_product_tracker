import type { ProductTray } from "./types";

export interface InspectionCounts {
  inspectedVialCount: number;
  uninspectedVialCount: number;
}

export function deriveInspectionStatus(
  inspectedVialCount: number,
  uninspectedVialCount: number,
): NonNullable<ProductTray["inspectionStatus"]> {
  if (inspectedVialCount === 0) return "UNINSPECTED";
  if (uninspectedVialCount === 0) return "INSPECTED";
  return "PARTIALLY_INSPECTED";
}

export function inferLegacyInspectionCounts(
  quantity: number | undefined,
  inspectionStatus: ProductTray["inspectionStatus"],
): InspectionCounts | null {
  if (!Number.isSafeInteger(quantity) || quantity === undefined || quantity < 0) return null;
  if (inspectionStatus === "INSPECTED") {
    return { inspectedVialCount: quantity, uninspectedVialCount: 0 };
  }
  if (inspectionStatus === "UNINSPECTED") {
    return { inspectedVialCount: 0, uninspectedVialCount: quantity };
  }
  return null;
}
