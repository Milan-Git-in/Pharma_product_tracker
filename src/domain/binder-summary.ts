import { Binder, ProductTray, WorkflowStage } from "./types";

export function addTrayStageSummaries(binders: Binder[], trays: ProductTray[], stages: WorkflowStage[]): Binder[] {
  const stageNames = new Map(stages.map((stage) => [stage.id, stage.name]));
  const countsByBinder = new Map<string, { total: number; byStage: Map<string, number> }>();

  for (const tray of trays) {
    let counts = countsByBinder.get(tray.binderId);
    if (!counts) {
      counts = { total: 0, byStage: new Map() };
      countsByBinder.set(tray.binderId, counts);
    }
    counts.total += 1;
    counts.byStage.set(tray.stageId, (counts.byStage.get(tray.stageId) || 0) + 1);
  }

  return binders.map((binder) => {
    const counts = countsByBinder.get(binder.id);
    if (!counts) return { ...binder, issuedTrayCount: 0 };
    const stageSummary = Array.from(counts.byStage.entries())
      .map(([stageId, count]) => `${stageNames.get(stageId) || stageId}: ${count}/${counts.total} trays`)
      .join(" · ");
    return { ...binder, stageSummary, issuedTrayCount: counts.total };
  });
}
