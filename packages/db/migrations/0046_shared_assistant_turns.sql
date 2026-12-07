-- postdot:common
ALTER TABLE assistant_shared_conversations
    ADD COLUMN event_sequence bigint NOT NULL DEFAULT 0 CHECK(event_sequence >= 0);

CREATE TABLE assistant_shared_turns (
    conversation_id text NOT NULL REFERENCES assistant_shared_conversations(id) ON DELETE CASCADE,
    position bigint NOT NULL CHECK(position > 0),
    author_id text REFERENCES "user"(id) ON DELETE SET NULL,
    author_name text NOT NULL,
    send_id text NOT NULL,
    credential_id text,
    admission_ceiling text NOT NULL,
    status text NOT NULL CHECK(status IN ('queued', 'running', 'completed', 'stopped', 'failed', 'review')),
    run_token text,
    lease_until bigint,
    answer_revision bigint NOT NULL DEFAULT 0,
    updated_at bigint NOT NULL,
    PRIMARY KEY (conversation_id, position),
    CHECK ((run_token IS NULL) = (lease_until IS NULL)),
    CHECK (status <> 'running' OR run_token IS NOT NULL),
    CHECK (status <> 'queued' OR run_token IS NULL)
);

CREATE UNIQUE INDEX assistant_shared_send_uidx ON assistant_shared_turns(conversation_id, author_id, send_id);
CREATE UNIQUE INDEX assistant_shared_running_uidx ON assistant_shared_turns(conversation_id)
    WHERE status = 'running';
CREATE UNIQUE INDEX assistant_shared_waiting_author_uidx ON assistant_shared_turns(conversation_id, author_id)
    WHERE status = 'queued';
CREATE INDEX assistant_shared_turn_status_idx ON assistant_shared_turns(status, conversation_id, position);

CREATE TABLE assistant_shared_messages (
    conversation_id text NOT NULL,
    position bigint NOT NULL,
    role text NOT NULL CHECK(role IN ('user', 'assistant')),
    id text NOT NULL,
    content text NOT NULL,
    created_at bigint NOT NULL,
    PRIMARY KEY (conversation_id, position, role),
    FOREIGN KEY (conversation_id, position)
        REFERENCES assistant_shared_turns(conversation_id, position) ON DELETE CASCADE
);

CREATE UNIQUE INDEX assistant_shared_message_id_uidx ON assistant_shared_messages(id);

-- An admitted effect may have crossed a process boundary. Its identity and receipt
-- survive a lost lease; only a settled effect may be used as a resume checkpoint.
CREATE TABLE assistant_shared_effects (
    conversation_id text NOT NULL,
    position bigint NOT NULL,
    effect_id text NOT NULL,
    step_key text NOT NULL,
    step bigint NOT NULL CHECK(step > 0),
    state text NOT NULL CHECK(state IN ('admitted', 'settled', 'uncertain')),
    checkpoint text,
    PRIMARY KEY (conversation_id, position, effect_id),
    FOREIGN KEY (conversation_id, position)
        REFERENCES assistant_shared_turns(conversation_id, position) ON DELETE CASCADE,
    CHECK ((state = 'settled') = (checkpoint IS NOT NULL))
);

CREATE UNIQUE INDEX assistant_shared_effect_key_uidx ON assistant_shared_effects(conversation_id, position, step_key);
CREATE UNIQUE INDEX assistant_shared_effect_step_uidx ON assistant_shared_effects(conversation_id, position, step);
CREATE UNIQUE INDEX assistant_shared_active_effect_uidx ON assistant_shared_effects(conversation_id)
    WHERE state = 'admitted';

-- Events contain a turn reference and status only. Partial text is read from the
-- authorized transcript and has no separate replay log.
CREATE TABLE assistant_shared_events (
    conversation_id text NOT NULL,
    sequence bigint NOT NULL CHECK(sequence > 0),
    position bigint NOT NULL,
    status text NOT NULL CHECK(status IN ('queued', 'running', 'completed', 'stopped', 'failed', 'review')),
    PRIMARY KEY (conversation_id, sequence),
    FOREIGN KEY (conversation_id, position)
        REFERENCES assistant_shared_turns(conversation_id, position) ON DELETE CASCADE
);

-- postdot:sqlite
CREATE TRIGGER assistant_shared_turn_admitted AFTER INSERT ON assistant_shared_turns
FOR EACH ROW BEGIN
    UPDATE assistant_shared_conversations SET event_sequence = event_sequence + 1
        WHERE id = NEW.conversation_id;
    INSERT INTO assistant_shared_events(conversation_id, sequence, position, status)
        SELECT id, event_sequence, NEW.position, NEW.status FROM assistant_shared_conversations
        WHERE id = NEW.conversation_id;
END;

CREATE TRIGGER assistant_shared_turn_changed AFTER UPDATE OF status, answer_revision ON assistant_shared_turns
FOR EACH ROW WHEN NEW.status <> OLD.status OR NEW.answer_revision <> OLD.answer_revision BEGIN
    UPDATE assistant_shared_conversations SET event_sequence = event_sequence + 1
        WHERE id = NEW.conversation_id;
    INSERT INTO assistant_shared_events(conversation_id, sequence, position, status)
        SELECT id, event_sequence, NEW.position, NEW.status FROM assistant_shared_conversations
        WHERE id = NEW.conversation_id;
END;

CREATE TRIGGER assistant_shared_stop_on_archive AFTER UPDATE OF state ON assistant_shared_conversations
FOR EACH ROW WHEN NEW.state = 'archived' AND OLD.state = 'active' BEGIN
    UPDATE assistant_shared_turns SET status = 'stopped', updated_at = NEW.updated_at
        WHERE conversation_id = NEW.id AND status IN ('queued', 'running');
END;

CREATE TRIGGER assistant_shared_stop_on_labs_insert AFTER INSERT ON installation_labs_settings
FOR EACH ROW WHEN NEW.feature_id = 'shared-assistant-conversations' AND NEW.enabled = 0 BEGIN
    UPDATE assistant_shared_turns SET status = 'stopped', updated_at = NEW.updated_at
        WHERE status IN ('queued', 'running');
END;

CREATE TRIGGER assistant_shared_stop_on_labs_update AFTER UPDATE OF enabled ON installation_labs_settings
FOR EACH ROW WHEN NEW.feature_id = 'shared-assistant-conversations' AND NEW.enabled = 0 BEGIN
    UPDATE assistant_shared_turns SET status = 'stopped', updated_at = NEW.updated_at
        WHERE status IN ('queued', 'running');
END;

-- postdot:postgres
CREATE FUNCTION assistant_shared_journal_turn() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE assistant_shared_conversations SET event_sequence = event_sequence + 1
        WHERE id = NEW.conversation_id;
    INSERT INTO assistant_shared_events(conversation_id, sequence, position, status)
        SELECT id, event_sequence, NEW.position, NEW.status FROM assistant_shared_conversations
        WHERE id = NEW.conversation_id;
    RETURN NEW;
END;
$$;

CREATE TRIGGER assistant_shared_turn_admitted AFTER INSERT ON assistant_shared_turns
FOR EACH ROW EXECUTE FUNCTION assistant_shared_journal_turn();

CREATE TRIGGER assistant_shared_turn_changed AFTER UPDATE OF status, answer_revision ON assistant_shared_turns
FOR EACH ROW WHEN (NEW.status <> OLD.status OR NEW.answer_revision <> OLD.answer_revision)
EXECUTE FUNCTION assistant_shared_journal_turn();

CREATE FUNCTION assistant_shared_stop_on_archive() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE assistant_shared_turns SET status = 'stopped', updated_at = NEW.updated_at
        WHERE conversation_id = NEW.id AND status IN ('queued', 'running');
    RETURN NEW;
END;
$$;

CREATE TRIGGER assistant_shared_stop_on_archive AFTER UPDATE OF state ON assistant_shared_conversations
FOR EACH ROW WHEN (NEW.state = 'archived' AND OLD.state = 'active')
EXECUTE FUNCTION assistant_shared_stop_on_archive();

CREATE FUNCTION assistant_shared_stop_on_labs_disable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE assistant_shared_turns SET status = 'stopped', updated_at = NEW.updated_at
        WHERE status IN ('queued', 'running');
    RETURN NEW;
END;
$$;

CREATE TRIGGER assistant_shared_stop_on_labs_insert AFTER INSERT ON installation_labs_settings
FOR EACH ROW WHEN (NEW.feature_id = 'shared-assistant-conversations' AND NEW.enabled = 0)
EXECUTE FUNCTION assistant_shared_stop_on_labs_disable();

CREATE TRIGGER assistant_shared_stop_on_labs_update AFTER UPDATE OF enabled ON installation_labs_settings
FOR EACH ROW WHEN (NEW.feature_id = 'shared-assistant-conversations' AND NEW.enabled = 0)
EXECUTE FUNCTION assistant_shared_stop_on_labs_disable();
