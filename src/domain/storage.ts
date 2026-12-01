import { Binder, CrateOccupancy } from "@/domain/types";

export function calculateCrateOccupancy(currentCrates: number, recordedPeak: number): CrateOccupancy {
  const peakCrates = Math.max(0, currentCrates, recordedPeak);
  return {
    currentCrates,
    peakCrates,
    percent: peakCrates ? Math.round((currentCrates / peakCrates) * 100) : 0,
  };
}

export function getProductIdentityKey(binder: Binder | undefined): string | undefined {
  if (!binder) return undefined;
  const productCode = binder.productCode?.trim().toUpperCase();
  if (productCode) return `CODE:${productCode}`;
  const productName = binder.productName.trim().replace(/\s+/g, " ").toUpperCase();
  if (!productName) return undefined;
  return `NAME:${productName}|STRENGTH:${binder.strength.trim().replace(/\s+/g, " ").toUpperCase()}`;
}
