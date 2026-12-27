-- How late a planned post may still leave, in minutes after its time. Null means it always leaves.
-- Beyond the limit it stops and waits for a person (SPEC-033).
--
-- Expand-only: a previous release ignores the column and sends late posts as before.

-- postdot:common
ALTER TABLE "projects" ADD COLUMN "late_post_limit_minutes" bigint DEFAULT 360;
