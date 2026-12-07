-- postdot:common
-- Shared project memory keeps the conversation a rule came from as restricted provenance. The
-- link clears when that conversation is deleted, so a retained rule never names a gone record.
ALTER TABLE project_guidelines ADD COLUMN source_conversation_id text
    REFERENCES assistant_shared_conversations(id) ON DELETE SET NULL;

-- One bounded extraction step per author message: a turn can add or replace one entry, never two.
CREATE UNIQUE INDEX project_guidelines_conversation_uidx
    ON project_guidelines(source_conversation_id, basis_message_id)
    WHERE source_conversation_id IS NOT NULL AND basis_message_id IS NOT NULL;

-- One approval row per parked tool call. The snapshot is pinned when the card is created and is
-- the only source execution reads, so a later model argument cannot change what was approved.
CREATE TABLE assistant_shared_approvals (
    conversation_id text NOT NULL,
    position bigint NOT NULL CHECK(position > 0),
    call_id text NOT NULL,
    tool text NOT NULL,
    snapshot text NOT NULL,
    target_key text NOT NULL,
    target_revision bigint,
    state text NOT NULL DEFAULT 'pending'
        CHECK(state IN ('pending', 'allowed', 'declined', 'expired', 'consumed')),
    decided_by_user_id text REFERENCES "user"(id) ON DELETE SET NULL,
    decided_credential_id text,
    decided_at bigint,
    expires_at bigint NOT NULL,
    created_at bigint NOT NULL,
    PRIMARY KEY (conversation_id, position, call_id),
    FOREIGN KEY (conversation_id, position)
        REFERENCES assistant_shared_turns(conversation_id, position) ON DELETE CASCADE,
    CHECK(expires_at > created_at),
    CHECK((state = 'pending') = (decided_at IS NULL)),
    CHECK(state <> 'pending' OR decided_by_user_id IS NULL)
);

CREATE INDEX assistant_shared_approvals_pending_idx
    ON assistant_shared_approvals(conversation_id, position, state);
CREATE INDEX assistant_shared_approvals_expiry_idx
    ON assistant_shared_approvals(expires_at) WHERE state = 'pending';
