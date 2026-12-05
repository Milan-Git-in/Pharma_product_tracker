-- Per-batch hold-time limit override (URS UBUS-11/12): when set, this value
-- replaces the matched hold rule's limitMinutes for every clock of this
-- binder's trays. NULL means the standard workflow rules apply.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "Binder" ADD COLUMN "holdLimitMinutes" INTEGER;

COMMIT;
