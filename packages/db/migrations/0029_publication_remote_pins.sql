-- postdot:common
ALTER TABLE publications ADD COLUMN remote_pin_claim_token text;
ALTER TABLE publications ADD COLUMN remote_pin_revision text;
ALTER TABLE publications ADD COLUMN remote_pinned integer;

CREATE TABLE publication_remote_pins (
    project_id text NOT NULL,
    publication_id text NOT NULL,
    request_id text NOT NULL,
    claim_token text NOT NULL,
    actor_id text NOT NULL,
    desired_pin integer NOT NULL CHECK (desired_pin IN (0, 1)),
    lease_expires_at bigint NOT NULL,
    effect_started_at bigint,
    finished_at bigint,
    outcome_json text,
    PRIMARY KEY (project_id, publication_id, request_id),
    FOREIGN KEY (project_id, publication_id) REFERENCES publications (project_id, id) ON DELETE CASCADE
);

CREATE INDEX publication_remote_pins_expiry_idx
    ON publication_remote_pins (lease_expires_at) WHERE finished_at IS NULL;

CREATE UNIQUE INDEX publication_remote_pins_claim_token_uidx
    ON publication_remote_pins (claim_token);
