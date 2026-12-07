-- Corridor transit stage kind. Must be committed before any row uses the new
-- enum value, so the stage insert lives in the next migration.

ALTER TYPE "WorkflowStageKind" ADD VALUE IF NOT EXISTS 'CORRIDOR';
