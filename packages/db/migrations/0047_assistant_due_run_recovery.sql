-- postdot:common
-- Durable lifecycle of a scheduled browser run. Before this migration a run was
-- a single row written before its conversation existed, with no way to tell a
-- claim from a finished run or from one the site may already have received.
-- Rows written by an earlier release are uncertain: their turn may have run, so
-- they wait for a person instead of publishing again.
ALTER TABLE assistant_due_runs
    ADD COLUMN state text NOT NULL DEFAULT 'needs_attention';

ALTER TABLE assistant_due_runs
    ADD COLUMN attempts bigint NOT NULL DEFAULT 1;

ALTER TABLE assistant_due_runs
    ADD COLUMN lease_owner text;

ALTER TABLE assistant_due_runs
    ADD COLUMN lease_expires_at bigint;

ALTER TABLE assistant_due_runs
    ADD COLUMN submit_started_at bigint;

ALTER TABLE assistant_due_runs
    ADD COLUMN reason text;

ALTER TABLE assistant_due_runs
    ADD COLUMN updated_at bigint NOT NULL DEFAULT 0;

UPDATE assistant_due_runs
SET reason = 'upgrade_uncertain'
WHERE state = 'needs_attention' AND reason IS NULL;

CREATE INDEX assistant_due_runs_state_idx
    ON assistant_due_runs (state, lease_expires_at);
