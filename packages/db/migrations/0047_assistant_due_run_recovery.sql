-- Durable lifecycle of a scheduled browser run. Before this migration a run was
-- a single row written before its conversation existed, with no way to tell a
-- claim from a finished run or from one the site may already have received.
-- Rows written by an earlier release are uncertain: their turn may have run, so
-- they wait for a person instead of publishing again.
--
-- `reason` defaults to upgrade_uncertain so a row written by a server that still
-- runs the previous release, which names neither column, is never read as a run
-- that stopped before reaching the site. Postdot's own writes name it.

-- postdot:sqlite
-- SQLite cannot add a CHECK constraint, so the table is rebuilt with its data and indexes.
ALTER TABLE assistant_due_runs RENAME TO assistant_due_runs_old;

CREATE TABLE assistant_due_runs (
    event_id text PRIMARY KEY NOT NULL REFERENCES audit_events(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    conversation_id text NOT NULL,
    publication_id text NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
    target_revision_id text NOT NULL,
    instruction_updated_at bigint NOT NULL,
    state text NOT NULL DEFAULT 'needs_attention'
        CONSTRAINT assistant_due_runs_state_valid
        CHECK (state in ('claiming', 'running', 'completed', 'needs_attention', 'failed')),
    attempts bigint NOT NULL DEFAULT 1
        CONSTRAINT assistant_due_runs_attempts_valid CHECK (attempts >= 1),
    lease_owner text,
    lease_expires_at bigint,
    submit_started_at bigint,
    reason text DEFAULT 'upgrade_uncertain',
    updated_at bigint NOT NULL DEFAULT 0
);

INSERT INTO assistant_due_runs
    (event_id, user_id, conversation_id, publication_id, target_revision_id,
     instruction_updated_at, state, attempts, reason, updated_at)
SELECT event_id, user_id, conversation_id, publication_id, target_revision_id,
    instruction_updated_at, 'needs_attention', 1, 'upgrade_uncertain', 0
FROM assistant_due_runs_old;

DROP TABLE assistant_due_runs_old;

CREATE UNIQUE INDEX assistant_due_runs_conversation_uidx
    ON assistant_due_runs (user_id, conversation_id);

CREATE INDEX assistant_due_runs_state_idx
    ON assistant_due_runs (state, lease_expires_at);

CREATE INDEX assistant_due_runs_conversation_idx
    ON assistant_due_runs (conversation_id);

-- postdot:postgres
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
    ADD COLUMN reason text DEFAULT 'upgrade_uncertain';

ALTER TABLE assistant_due_runs
    ADD COLUMN updated_at bigint NOT NULL DEFAULT 0;

ALTER TABLE assistant_due_runs
    ADD CONSTRAINT assistant_due_runs_state_valid
    CHECK (state IN ('claiming', 'running', 'completed', 'needs_attention', 'failed'));

ALTER TABLE assistant_due_runs
    ADD CONSTRAINT assistant_due_runs_attempts_valid CHECK (attempts >= 1);

CREATE INDEX assistant_due_runs_state_idx
    ON assistant_due_runs (state, lease_expires_at);

CREATE INDEX assistant_due_runs_conversation_idx
    ON assistant_due_runs (conversation_id);
