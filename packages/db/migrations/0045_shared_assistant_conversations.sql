-- postdot:common
CREATE TABLE assistant_shared_conversations (
    id text PRIMARY KEY NOT NULL,
    created_by_user_id text REFERENCES "user"(id) ON DELETE SET NULL,
    created_by_name text NOT NULL,
    title text NOT NULL,
    connection_id text NOT NULL,
    model text NOT NULL,
    reasoning_level text,
    revision bigint NOT NULL DEFAULT 1 CHECK(revision > 0),
    state text NOT NULL DEFAULT 'active' CHECK(state IN ('active', 'archived')),
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL,
    last_activity_at bigint NOT NULL,
    archived_at bigint,
    CHECK((state = 'active' AND archived_at IS NULL) OR
          (state = 'archived' AND archived_at IS NOT NULL))
);

CREATE INDEX assistant_shared_retention_idx ON assistant_shared_conversations(last_activity_at);

-- The latest position is the current scope. Every position remains an audience requirement.
-- Older projects can lack a workspace. The direct project FK still applies to them.
CREATE TABLE assistant_shared_scopes (
    conversation_id text NOT NULL REFERENCES assistant_shared_conversations(id) ON DELETE CASCADE,
    position bigint NOT NULL CHECK(position > 0),
    scope_kind text NOT NULL CHECK(scope_kind IN ('project', 'channel', 'cross_project', 'private')),
    workspace_id text,
    project_id text REFERENCES projects(id),
    channel_id text,
    private_user_id text REFERENCES "user"(id),
    changed_by_user_id text REFERENCES "user"(id) ON DELETE SET NULL,
    created_at bigint NOT NULL,
    PRIMARY KEY (conversation_id, position),
    FOREIGN KEY (workspace_id, project_id) REFERENCES projects(workspace_id, id),
    FOREIGN KEY (project_id, channel_id) REFERENCES project_channel_attachments(project_id, channel_id),
    CHECK (
        (scope_kind = 'project' AND project_id IS NOT NULL AND channel_id IS NULL AND private_user_id IS NULL)
        OR (scope_kind = 'channel' AND workspace_id IS NOT NULL AND project_id IS NOT NULL AND channel_id IS NOT NULL AND private_user_id IS NULL)
        OR (scope_kind = 'cross_project' AND workspace_id IS NULL AND project_id IS NULL AND channel_id IS NULL AND private_user_id IS NULL)
        OR (scope_kind = 'private' AND workspace_id IS NULL AND project_id IS NULL AND channel_id IS NULL AND private_user_id IS NOT NULL)
    )
);

-- The composite FK includes scope_kind so set members can reference only cross-project scopes.
CREATE UNIQUE INDEX assistant_shared_scopes_kind_uidx ON assistant_shared_scopes(conversation_id, position, scope_kind);
CREATE INDEX assistant_shared_scopes_project_idx ON assistant_shared_scopes(project_id, channel_id);
CREATE INDEX assistant_shared_scopes_channel_idx ON assistant_shared_scopes(channel_id);
CREATE INDEX assistant_shared_scopes_private_user_idx ON assistant_shared_scopes(private_user_id);

CREATE TABLE assistant_shared_scope_projects (
    conversation_id text NOT NULL,
    position bigint NOT NULL,
    scope_kind text NOT NULL DEFAULT 'cross_project' CHECK(scope_kind = 'cross_project'),
    workspace_id text,
    project_id text NOT NULL REFERENCES projects(id),
    PRIMARY KEY (conversation_id, position, project_id),
    FOREIGN KEY (conversation_id, position, scope_kind)
        REFERENCES assistant_shared_scopes(conversation_id, position, scope_kind) ON DELETE CASCADE,
    FOREIGN KEY (workspace_id, project_id) REFERENCES projects(workspace_id, id)
);

CREATE INDEX assistant_shared_scope_projects_project_idx ON assistant_shared_scope_projects(project_id);

CREATE TABLE assistant_shared_participants (
    conversation_id text NOT NULL REFERENCES assistant_shared_conversations(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    joined_at bigint,
    pinned integer NOT NULL DEFAULT 0 CHECK(pinned IN (0, 1)),
    PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX assistant_shared_participants_user_idx ON assistant_shared_participants(user_id);

-- Parent lifecycle changes and conversation retirement commit together, including changes
-- made by an older release that still uses the expanded schema.
-- postdot:sqlite
-- Remove the whole conversation when its sole reader is deleted to preserve scope history.
CREATE TRIGGER assistant_shared_private_user_delete BEFORE DELETE ON "user"
FOR EACH ROW BEGIN
    DELETE FROM assistant_shared_conversations WHERE id IN (
        SELECT conversation_id FROM assistant_shared_scopes WHERE private_user_id = OLD.id
    );
END;

CREATE TRIGGER assistant_shared_project_delete BEFORE DELETE ON projects
FOR EACH ROW BEGIN
    DELETE FROM assistant_shared_conversations WHERE id IN (
        SELECT conversation_id FROM assistant_shared_scopes WHERE project_id = OLD.id
        UNION
        SELECT conversation_id FROM assistant_shared_scope_projects WHERE project_id = OLD.id
    );
END;

CREATE TRIGGER assistant_shared_channel_delete BEFORE DELETE ON channels
FOR EACH ROW BEGIN
    DELETE FROM assistant_shared_conversations WHERE id IN (
        SELECT conversation_id FROM assistant_shared_scopes WHERE channel_id = OLD.id
    );
END;

CREATE TRIGGER assistant_shared_attachment_detach AFTER UPDATE OF state ON project_channel_attachments
FOR EACH ROW WHEN NEW.state = 'detached' AND OLD.state = 'active' BEGIN
    UPDATE assistant_shared_conversations
    SET state = 'archived', archived_at = NEW.detached_at, updated_at = max(updated_at, NEW.detached_at),
        revision = revision + 1
    WHERE state = 'active' AND id IN (
        SELECT conversation_id FROM assistant_shared_scopes
        WHERE project_id = NEW.project_id AND channel_id = NEW.channel_id
    );
END;

-- postdot:postgres
CREATE FUNCTION assistant_shared_private_user_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM assistant_shared_conversations WHERE id IN (
        SELECT conversation_id FROM assistant_shared_scopes WHERE private_user_id = OLD.id
    );
    RETURN OLD;
END;
$$;

CREATE TRIGGER assistant_shared_private_user_delete BEFORE DELETE ON "user"
FOR EACH ROW EXECUTE FUNCTION assistant_shared_private_user_delete();

CREATE FUNCTION assistant_shared_project_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM assistant_shared_conversations WHERE id IN (
        SELECT conversation_id FROM assistant_shared_scopes WHERE project_id = OLD.id
        UNION
        SELECT conversation_id FROM assistant_shared_scope_projects WHERE project_id = OLD.id
    );
    RETURN OLD;
END;
$$;

CREATE TRIGGER assistant_shared_project_delete BEFORE DELETE ON projects
FOR EACH ROW EXECUTE FUNCTION assistant_shared_project_delete();

CREATE FUNCTION assistant_shared_channel_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM assistant_shared_conversations WHERE id IN (
        SELECT conversation_id FROM assistant_shared_scopes WHERE channel_id = OLD.id
    );
    RETURN OLD;
END;
$$;

CREATE TRIGGER assistant_shared_channel_delete BEFORE DELETE ON channels
FOR EACH ROW EXECUTE FUNCTION assistant_shared_channel_delete();

CREATE FUNCTION assistant_shared_attachment_detach() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE assistant_shared_conversations
    SET state = 'archived', archived_at = NEW.detached_at, updated_at = greatest(updated_at, NEW.detached_at),
        revision = revision + 1
    WHERE state = 'active' AND id IN (
        SELECT conversation_id FROM assistant_shared_scopes
        WHERE project_id = NEW.project_id AND channel_id = NEW.channel_id
    );
    RETURN NEW;
END;
$$;

CREATE TRIGGER assistant_shared_attachment_detach AFTER UPDATE OF state ON project_channel_attachments
FOR EACH ROW WHEN (NEW.state = 'detached' AND OLD.state = 'active')
EXECUTE FUNCTION assistant_shared_attachment_detach();
