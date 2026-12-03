-- postdot:common
ALTER TABLE publications ADD COLUMN remote_edit_claim_token text;
ALTER TABLE publications ADD COLUMN remote_edit_revision text;
ALTER TABLE publications ADD COLUMN remote_edit_content_json text;

CREATE TABLE publication_remote_edits (
    project_id text NOT NULL,
    publication_id text NOT NULL,
    request_id text NOT NULL,
    claim_token text NOT NULL,
    actor_id text NOT NULL,
    content_json text NOT NULL,
    lease_expires_at bigint NOT NULL,
    effect_started_at bigint,
    finished_at bigint,
    outcome_json text,
    PRIMARY KEY (project_id, publication_id, request_id),
    FOREIGN KEY (project_id, publication_id) REFERENCES publications (project_id, id) ON DELETE CASCADE
);

CREATE INDEX publication_remote_edits_expiry_idx
    ON publication_remote_edits (lease_expires_at) WHERE finished_at IS NULL;

CREATE UNIQUE INDEX publication_remote_edits_claim_token_uidx
    ON publication_remote_edits (claim_token);
