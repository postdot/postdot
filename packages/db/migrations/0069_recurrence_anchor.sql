-- Recurrence anchor (0.8 candidate 6): moving one occurrence of an evergreen
-- recurring publication can leave the following occurrences on their original
-- cadence. When a move chooses "this occurrence only", the publication's
-- original scheduled time is kept here, and the successor is spawned from the
-- anchor instead of from the actual publish time. Undoing the move clears it.
--
-- Expand-only: older releases ignore the column and spawn from publish time,
-- which is the pre-existing behaviour.

-- postdot:common
ALTER TABLE "publications" ADD "recurrence_anchor_at" bigint;
