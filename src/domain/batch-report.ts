import type { MovementEvent, ProductTray, WorkflowStage } from "./types";

export interface StageInspectionSummary {
  stageId: string;
  stageName: string;
  trayCount: number;
  inspectedTrayCount: number;
  totalVials: number;
  inspectedVials: number;
  uninspectedVials: number;
  missingQuantityCount: number;
  missingInspectedQuantityCount: number;
  missingUninspectedQuantityCount: number;
}

export interface ColdRoomTimeSummary {
  totalDurationMs: number | null;
  completedExcursions: number;
  activeExcursionStartedAt?: string;
  hasRecords: boolean;
  historyIncomplete: boolean;
}

export function summarizeInspectedVials(
  trays: ProductTray[],
  stages: WorkflowStage[],
): StageInspectionSummary[] {
  const stageOrder = new Map(stages.map((stage, index) => [stage.id, index]));
  const summaries = new Map<string, StageInspectionSummary>();

  for (const tray of trays) {
    let summary = summaries.get(tray.stageId);
    if (!summary) {
      summary = {
        stageId: tray.stageId,
        stageName: stages.find((stage) => stage.id === tray.stageId)?.name || tray.stageId,
        trayCount: 0,
        inspectedTrayCount: 0,
        totalVials: 0,
        inspectedVials: 0,
        uninspectedVials: 0,
        missingQuantityCount: 0,
        missingInspectedQuantityCount: 0,
        missingUninspectedQuantityCount: 0,
      };
      summaries.set(tray.stageId, summary);
    }

    summary.trayCount += 1;
    const inspected = tray.inspectionStatus === "INSPECTED";
    if (inspected) summary.inspectedTrayCount += 1;

    if (tray.quantity === undefined || !Number.isFinite(tray.quantity) || tray.quantity < 0) {
      summary.missingQuantityCount += 1;
      if (inspected) summary.missingInspectedQuantityCount += 1;
      else summary.missingUninspectedQuantityCount += 1;
      continue;
    }

    summary.totalVials += tray.quantity;
    if (inspected) summary.inspectedVials += tray.quantity;
    else summary.uninspectedVials += tray.quantity;
  }

  return Array.from(summaries.values()).sort((a, b) =>
    (stageOrder.get(a.stageId) ?? Number.MAX_SAFE_INTEGER) -
      (stageOrder.get(b.stageId) ?? Number.MAX_SAFE_INTEGER) ||
    a.stageName.localeCompare(b.stageName)
  );
}

export function summarizeColdRoomTime(
  events: MovementEvent[],
  now: number,
): ColdRoomTimeSummary {
  let activeStart: { at: number; value: string } | undefined;
  let totalDurationMs = 0;
  let hasKnownDuration = false;
  let hasRecords = false;
  let historyIncomplete = false;
  let completedExcursions = 0;

  const orderedEvents = [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  for (const event of orderedEvents) {
    if (event.type !== "UNLOAD" && event.type !== "LOAD") continue;
    hasRecords = true;
    const eventTime = Date.parse(event.at);
    if (!Number.isFinite(eventTime)) {
      historyIncomplete = true;
      continue;
    }

    if (event.type === "UNLOAD") {
      if (activeStart) {
        historyIncomplete = true;
        continue;
      }
      activeStart = { at: eventTime, value: event.at };
      continue;
    }

    if (!activeStart || eventTime < activeStart.at) {
      historyIncomplete = true;
      continue;
    }

    totalDurationMs += eventTime - activeStart.at;
    hasKnownDuration = true;
    completedExcursions += 1;
    activeStart = undefined;
  }

  if (activeStart) {
    if (Number.isFinite(now) && now >= activeStart.at) {
      totalDurationMs += now - activeStart.at;
      hasKnownDuration = true;
    } else {
      historyIncomplete = true;
    }
  }

  return {
    totalDurationMs: hasKnownDuration ? totalDurationMs : null,
    completedExcursions,
    ...(activeStart ? { activeExcursionStartedAt: activeStart.value } : {}),
    hasRecords,
    historyIncomplete,
  };
}
