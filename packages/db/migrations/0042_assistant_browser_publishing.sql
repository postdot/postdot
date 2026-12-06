-- postdot:common
CREATE TABLE assistant_channel_instructions (
    project_id text NOT NULL,
    channel_id text NOT NULL,
    user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    instruction text NOT NULL,
    browser_profile text NOT NULL,
    updated_at bigint NOT NULL,
    PRIMARY KEY (project_id, channel_id),
    FOREIGN KEY (project_id, channel_id)
        REFERENCES project_channel_attachments (project_id, channel_id) ON DELETE CASCADE
);

CREATE TABLE assistant_due_runs (
    event_id text PRIMARY KEY NOT NULL REFERENCES audit_events(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    conversation_id text NOT NULL,
    publication_id text NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
    target_revision_id text NOT NULL,
    instruction_updated_at bigint NOT NULL
);

CREATE UNIQUE INDEX assistant_due_runs_conversation_uidx
    ON assistant_due_runs (user_id, conversation_id);
