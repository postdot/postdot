-- postdot:common
CREATE TABLE assistant_search_erasure (
    user_id text PRIMARY KEY NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    erased_at bigint NOT NULL
);

CREATE TABLE assistant_search_progress (
    user_id text NOT NULL,
    conversation_id text NOT NULL,
    cursor_id bigint NOT NULL,
    PRIMARY KEY (user_id, conversation_id),
    FOREIGN KEY (user_id, conversation_id)
        REFERENCES assistant_conversations (user_id, id) ON DELETE CASCADE
);

CREATE TABLE assistant_search_messages (
    user_id text NOT NULL,
    conversation_id text NOT NULL,
    message_id bigint NOT NULL,
    body text NOT NULL,
    terms text NOT NULL,
    PRIMARY KEY (user_id, conversation_id, message_id),
    FOREIGN KEY (user_id, conversation_id)
        REFERENCES assistant_conversations (user_id, id) ON DELETE CASCADE
);

-- postdot:sqlite
CREATE VIRTUAL TABLE assistant_search_fts USING fts5(
    terms, content='assistant_search_messages', tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER assistant_search_fts_insert AFTER INSERT ON assistant_search_messages BEGIN
    INSERT INTO assistant_search_fts (rowid, terms) VALUES (new.rowid, new.terms);
END;

CREATE TRIGGER assistant_search_fts_delete AFTER DELETE ON assistant_search_messages BEGIN
    INSERT INTO assistant_search_fts (assistant_search_fts, rowid, terms)
    VALUES ('delete', old.rowid, old.terms);
END;

-- postdot:postgres
CREATE INDEX assistant_search_fts_idx ON assistant_search_messages
    USING gin (to_tsvector('simple', terms));
