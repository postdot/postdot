-- postdot:common
CREATE TABLE assistant_conversations (
    user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    id text NOT NULL,
    title text NOT NULL,
    model text NOT NULL,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL,
    last_message_at bigint NOT NULL,
    pinned integer NOT NULL DEFAULT 0,
    named integer NOT NULL DEFAULT 0,
    pending integer NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, id)
);

CREATE INDEX assistant_conversations_history_idx ON assistant_conversations (user_id, pinned, updated_at);
CREATE INDEX assistant_conversations_retention_idx ON assistant_conversations (last_message_at);

CREATE TABLE assistant_model_preferences (
    user_id text PRIMARY KEY NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    model text NOT NULL
);
