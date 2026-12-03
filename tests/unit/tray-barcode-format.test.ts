import { describe, expect, it } from "vitest";
import {
  generateUniqueBarcodeBatch,
  TRAY_BARCODE_FORMAT,
} from "../../src/domain/barcode";

describe("tray barcode format", () => {
  it("uses the distinct T prefix and does not share the binder format", () => {
    const year = String(new Date().getFullYear()).slice(-2);
    const trayCode = generateUniqueBarcodeBatch(
      TRAY_BARCODE_FORMAT,
      1,
      1,
      new Set(),
    ).barcodes[0];

    expect(trayCode).toBe(`T-${year}-00001`);
    expect(TRAY_BARCODE_FORMAT.entity).toBe("TRAY");
  });
});
