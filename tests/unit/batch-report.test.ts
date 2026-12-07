import { describe, expect, it } from "vitest";
import { summarizeColdRoomExcursions, summarizeColdRoomTime, summarizeInspectedVials } from "../../src/domain/batch-report";
import type { MovementEvent, ProductTray, WorkflowStage } from "../../src/domain/types";

function makeTray(
  id: string,
  stageId: string,
  quantity: number | undefined,
  inspectionStatus: ProductTray["inspectionStatus"],
): ProductTray {
  return {
    id,
    binderId: "binder-1",
    trayNumber: Number(id.replace("tray-", "")),
    barcode: id,
    ...(quantity === undefined ? {} : { quantity }),
    ...(inspectionStatus ? { inspectionStatus } : {}),
    stageId,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    version: 1,
    locked: false,
  };
}

function makeEvent(id: string, type: MovementEvent["type"], at: string): MovementEvent {
  return {
    id,
    binderId: "binder-1",
    trayId: "tray-1",
    type,
    remarks: "",
    at,
    by: "operator-1",
  };
}

describe("batch report calculations", () => {
  it("sums tray vial quantities by current stage and inspection status", () => {
    const stages: WorkflowStage[] = [
      { id: "stage-1", name: "Cold room", kind: "STORAGE", order: 1, nextStageIds: [], allowedRoles: [], remarksRequired: false },
      { id: "stage-2", name: "Inspection", kind: "PROCESS", order: 2, nextStageIds: [], allowedRoles: [], remarksRequired: false },
    ];

    expect(summarizeInspectedVials([
      makeTray("tray-1", "stage-2", 120, "INSPECTED"),
      makeTray("tray-2", "stage-2", 80, "UNINSPECTED"),
      makeTray("tray-3", "stage-1", undefined, "INSPECTED"),
    ], stages)).toEqual([
      {
        stageId: "stage-1",
        stageName: "Cold room",
        trayCount: 1,
        inspectedTrayCount: 1,
        totalVials: 0,
        inspectedVials: 0,
        uninspectedVials: 0,
        missingQuantityCount: 1,
        missingInspectedQuantityCount: 1,
        missingUninspectedQuantityCount: 0,
      },
      {
        stageId: "stage-2",
        stageName: "Inspection",
        trayCount: 2,
        inspectedTrayCount: 1,
        totalVials: 200,
        inspectedVials: 120,
        uninspectedVials: 80,
        missingQuantityCount: 0,
        missingInspectedQuantityCount: 0,
        missingUninspectedQuantityCount: 0,
      },
    ]);
  });

  it("sums completed and active cold-room excursions without treating unmatched loads as zero", () => {
    const summary = summarizeColdRoomTime([
      makeEvent("unload-1", "UNLOAD", "2026-01-01T00:00:00.000Z"),
      makeEvent("load-1", "LOAD", "2026-01-01T00:10:00.000Z"),
      makeEvent("unload-2", "UNLOAD", "2026-01-01T00:20:00.000Z"),
    ], Date.parse("2026-01-01T00:25:00.000Z"));

    expect(summary).toEqual({
      totalDurationMs: 15 * 60_000,
      completedExcursions: 1,
      activeExcursionStartedAt: "2026-01-01T00:20:00.000Z",
      hasRecords: true,
      historyIncomplete: false,
    });
    expect(summarizeColdRoomTime([
      makeEvent("load-without-unload", "LOAD", "2026-01-01T00:10:00.000Z"),
    ], Date.parse("2026-01-01T00:25:00.000Z"))).toMatchObject({
      totalDurationMs: null,
      hasRecords: true,
      historyIncomplete: true,
    });
  });

  it("pairs excursion rows, ignores first-entry loads, and counts open excursions through now", () => {
    const trays = [makeTray("tray-1", "cold-room", 100, "INSPECTED")];
    const events: MovementEvent[] = [
      // First cold-room entry — a LOAD with no preceding UNLOAD is not an excursion return.
      { ...makeEvent("load-first", "LOAD", "2026-01-01T00:00:00.000Z"), trayId: "tray-1" },
      {
        ...makeEvent("unload-1", "UNLOAD", "2026-01-01T00:05:00.000Z"),
        trayId: "tray-1",
        quantitySnapshot: 100,
        inspectedVialCountSnapshot: 100,
        uninspectedVialCountSnapshot: 0,
        inspectionStatusSnapshot: "INSPECTED",
      },
      {
        ...makeEvent("load-1", "LOAD", "2026-01-01T00:20:00.000Z"),
        trayId: "tray-1",
        dilutionVialCount: 5,
        inspectedVialCountSnapshot: 95,
        uninspectedVialCountSnapshot: 0,
        inspectionStatusSnapshot: "INSPECTED",
      },
      { ...makeEvent("unload-2", "UNLOAD", "2026-01-01T01:00:00.000Z"), trayId: "tray-1", quantitySnapshot: 95 },
    ];

    const summary = summarizeColdRoomExcursions(events, trays, Date.parse("2026-01-01T01:30:00.000Z"));

    expect(summary.historyIncomplete).toBe(false);
    expect(summary.rows).toHaveLength(2);
    expect(summary.rows[0]).toMatchObject({
      trayNumber: 1,
      durationMs: 15 * 60_000,
      open: false,
      vialsOutside: 100,
      dilutionVialCount: 5,
      inspectedVialsReturned: 95,
      uninspectedVialsReturned: 0,
    });
    expect(summary.rows[1]).toMatchObject({ open: true, durationMs: 30 * 60_000 });
    // 15 min closed + 30 min open-through-now
    expect(summary.totalDurationMs).toBe(45 * 60_000);
  });
});
