import { describe, expect, it } from "vitest";
import { addTrayStageSummaries } from "../../src/domain/binder-summary";
import type { Binder, ProductTray, WorkflowStage } from "../../src/domain/types";

function makeBinder(id: string): Binder {
  return {
    id,
    productName: "Product",
    strength: "10 mg",
    lotNo: `LOT-${id}`,
    batchNo: `BATCH-${id}`,
    departmentId: "department-1",
    receivedFromFillingAt: "2026-01-01T00:00:00.000Z",
    stageId: "stage-1",
    createdBy: "user-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    version: 1,
    locked: false,
  };
}

function makeTray(id: string, binderId: string, stageId: string): ProductTray {
  return {
    id,
    binderId,
    trayNumber: 1,
    barcode: id,
    stageId,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    version: 1,
    locked: false,
  };
}

describe("addTrayStageSummaries", () => {
  it("counts trays per binder and preserves stage encounter order", () => {
    const firstBinder = makeBinder("binder-1");
    const secondBinder = { ...makeBinder("binder-2"), stageSummary: "existing summary" };
    const stages: WorkflowStage[] = [
      { id: "stage-1", name: "Filling", kind: "START", order: 1, nextStageIds: [], allowedRoles: [], remarksRequired: false },
      { id: "stage-2", name: "Inspection", kind: "PROCESS", order: 2, nextStageIds: [], allowedRoles: [], remarksRequired: false },
    ];

    expect(addTrayStageSummaries(
      [firstBinder, secondBinder],
      [
        makeTray("tray-1", "binder-1", "stage-1"),
        makeTray("tray-2", "binder-1", "stage-2"),
        makeTray("tray-3", "binder-1", "stage-1"),
      ],
      stages,
    )).toEqual([
      { ...firstBinder, stageSummary: "Filling: 2/3 trays · Inspection: 1/3 trays", issuedTrayCount: 3 },
      { ...secondBinder, issuedTrayCount: 0 },
    ]);
  });
});
