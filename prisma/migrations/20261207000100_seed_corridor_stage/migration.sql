-- Corridor transit stage: reachable from and to every phase without configured
-- WorkflowTransition rows; moveTrayStage treats CORRIDOR-kind stages as
-- wildcard links. Dwell time in this stage counts toward hold clocks.

INSERT INTO "WorkflowStage" ("id", "name", "kind", "order", "remarksRequired", "active", "version")
SELECT
  'corridor',
  'Corridor (outside cold room)',
  'CORRIDOR'::"WorkflowStageKind",
  COALESCE((
    SELECT MAX("order") + 1
    FROM "WorkflowStage" AS scoped
    WHERE scoped."version" = outer_version."ver"
  ), 1),
  true,
  true,
  outer_version."ver"
FROM (SELECT COALESCE(MAX("version"), 1) AS "ver" FROM "WorkflowStage") AS outer_version
WHERE NOT EXISTS (SELECT 1 FROM "WorkflowStage" WHERE "id" = 'corridor');

INSERT INTO "WorkflowStageRole" ("stageId", "role")
SELECT 'corridor', 'INITIATOR'::"AppRole"
WHERE EXISTS (SELECT 1 FROM "WorkflowStage" WHERE "id" = 'corridor')
  AND NOT EXISTS (SELECT 1 FROM "WorkflowStageRole" WHERE "stageId" = 'corridor');
