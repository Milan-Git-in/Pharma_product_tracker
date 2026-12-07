-- Dashboard "today" aggregates filter MovementEvent purely on `at`; the
-- existing composite indexes all lead with another column, so a range scan
-- would seq-scan the table. CONCURRENTLY keeps writes unblocked (one
-- statement per file, per project migration rules).
CREATE INDEX CONCURRENTLY "MovementEvent_at_idx" ON "MovementEvent"("at");
