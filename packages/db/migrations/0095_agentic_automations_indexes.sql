-- Scheduler and foreign-key indexes for agentic automations (0094 follow-up).
--
-- `agentic_automations_due_idx` gains `id`: the scheduler's due query orders
-- by (next_run_at, id), and the two-column index from 0094 left the id term
-- to a temporary sort on every tick (measured with EXPLAIN QUERY PLAN before
-- and after; the three-column index serves the order directly). The runs
-- list index gains `id` for the same reason: its
-- `order by started_at desc, id desc` spilled the id term. Both indexes keep
-- their names and left prefixes, so no other query changes plan.
--
-- The three remaining indexes cover the foreign keys 0094 left without indexes:
-- `agentic_automations.owner_user_id`, `agentic_automation_runs.project_id`
-- and `agentic_automation_runs.triggered_by_user_id`. Without them, deleting
-- a user or a project full-scans the child table, row by row under
-- ON DELETE cascade.
--
-- Expand-only: the previous release ignores these indexes.

-- postdot:common
DROP INDEX IF EXISTS "agentic_automations_due_idx";
CREATE INDEX "agentic_automations_due_idx" ON "agentic_automations" ("status", "next_run_at", "id");

DROP INDEX IF EXISTS "agentic_automation_runs_automation_idx";
CREATE INDEX "agentic_automation_runs_automation_idx" ON "agentic_automation_runs" ("automation_id", "started_at", "id");

CREATE INDEX "agentic_automations_owner_idx" ON "agentic_automations" ("owner_user_id");

CREATE INDEX "agentic_automation_runs_project_idx" ON "agentic_automation_runs" ("project_id");

CREATE INDEX "agentic_automation_runs_triggered_by_user_idx" ON "agentic_automation_runs" ("triggered_by_user_id");
