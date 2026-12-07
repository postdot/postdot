-- postdot:common
-- Shared Assistant search keeps its own rows and indexes, keyed by the shared conversation.
-- The private tables from #198 are untouched, so a shared conversation never appears in the
-- owner-only search and a private transcript is never indexed twice.
--
-- A row is written by the admission step that commits the message it quotes, and it is deleted
-- by the transcript it belongs to. There is no backfill, so an interrupted run cannot restore
-- text that was erased while it was away.
CREATE TABLE assistant_shared_search_messages (
    conversation_id text NOT NULL,
    position bigint NOT NULL CHECK(position > 0),
    role text NOT NULL CHECK(role IN ('user', 'assistant')),
    -- Orders the rows of one conversation: a user message precedes its answer.
    sequence bigint NOT NULL,
    -- The stable anchor a search result links to. It is unique per message.
    message_id text NOT NULL,
    body text NOT NULL,
    terms text NOT NULL,
    PRIMARY KEY (conversation_id, position, role),
    FOREIGN KEY (conversation_id, position, role)
        REFERENCES assistant_shared_messages (conversation_id, position, role) ON DELETE CASCADE
);

-- One hit per conversation needs a single stable latest row, so the sequence is unique.
CREATE UNIQUE INDEX assistant_shared_search_sequence_uidx
    ON assistant_shared_search_messages(conversation_id, sequence);

-- A mentioned person and their inbox row are the same fact: the notice is delivered once.
-- The row disappears with the message that carries the mention, and a mention records no
-- person who could not read the conversation when it was committed.
CREATE TABLE assistant_shared_mentions (
    conversation_id text NOT NULL,
    position bigint NOT NULL,
    message_id text NOT NULL,
    mentioned_user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    created_at bigint NOT NULL,
    read_at bigint,
    PRIMARY KEY (conversation_id, position, mentioned_user_id),
    FOREIGN KEY (conversation_id, position)
        REFERENCES assistant_shared_turns (conversation_id, position) ON DELETE CASCADE
);

CREATE INDEX assistant_shared_mentions_inbox_idx
    ON assistant_shared_mentions(mentioned_user_id, read_at, created_at);

-- postdot:sqlite
CREATE VIRTUAL TABLE assistant_shared_search_fts USING fts5(
    terms, content='assistant_shared_search_messages', tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER assistant_shared_search_fts_insert
AFTER INSERT ON assistant_shared_search_messages BEGIN
    INSERT INTO assistant_shared_search_fts (rowid, terms) VALUES (new.rowid, new.terms);
END;

CREATE TRIGGER assistant_shared_search_fts_delete
AFTER DELETE ON assistant_shared_search_messages BEGIN
    INSERT INTO assistant_shared_search_fts (assistant_shared_search_fts, rowid, terms)
    VALUES ('delete', old.rowid, old.terms);
END;

-- postdot:postgres
CREATE INDEX assistant_shared_search_fts_idx ON assistant_shared_search_messages
    USING gin (to_tsvector('simple', terms));
