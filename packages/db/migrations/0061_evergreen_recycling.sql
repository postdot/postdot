-- Evergreen recycling: a publication may repeat itself on a fixed cadence.
--
-- A publication carries its own recurrence rule inline. `recurrence_interval_days`
-- is null on publications that never repeat. When a recurring publication is
-- published, the completion path deactivates the rule on that occurrence and
-- inserts the next occurrence as a new scheduled publication, so a retry of the
-- completion can never spawn a second copy. `recurrence_run_count` counts how
-- many successors this occurrence's chain has already spawned, and
-- `recurrence_max_runs` caps the total number of occurrences in the chain
-- (null means unlimited).
--
-- Expand-only: older releases ignore the new columns.

-- postdot:common
ALTER TABLE "publications" ADD COLUMN "recurrence_interval_days" bigint
    CONSTRAINT "publications_recurrence_interval_valid"
    CHECK ("recurrence_interval_days" is null or ("recurrence_interval_days" >= 7 and "recurrence_interval_days" <= 365));

ALTER TABLE "publications" ADD COLUMN "recurrence_max_runs" bigint
    CONSTRAINT "publications_recurrence_max_runs_valid"
    CHECK ("recurrence_max_runs" is null or "recurrence_max_runs" >= 1);

ALTER TABLE "publications" ADD COLUMN "recurrence_run_count" bigint NOT NULL DEFAULT 0
    CONSTRAINT "publications_recurrence_run_count_valid"
    CHECK ("recurrence_run_count" >= 0);

ALTER TABLE "publications" ADD COLUMN "recurrence_active" bigint NOT NULL DEFAULT 0
    CONSTRAINT "publications_recurrence_active_valid"
    CHECK ("recurrence_active" in (0, 1));
