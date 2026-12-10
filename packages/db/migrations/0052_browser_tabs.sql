-- Browser tab records (SPEC-022 PR 3).
-- Tabs are records, not processes: a conversation keeps its own tab strip and a
-- pane opened outside any conversation uses the project's strip. Both strips
-- ride on the same per-project browser session from PR 2, so both are signed
-- in. A tab becomes a real page only when it is activated; the strip itself
-- costs no Chromium pages.
--
-- Conversations carry no project id, so a conversation tab set binds to one
-- project the first time a tab is opened in it: browser_views.project_id is
-- null until then and immutable afterwards, and the store refuses to open a
-- tab for a second project in the same set. The project cascade deletes a
-- set with its project; the conversation triggers below delete a set with
-- its private conversation. A conversation removed through its owner's
-- cascade hits browser_views.user_id instead, because foreign key cascades
-- do not fire the trigger on assistant_conversations in SQLite.
--
-- browser_tabs holds at most 12 rows per set (enforced by the store, which
-- evicts the least recently active tab) and browser_tab_visits retains the
-- most recent 20 URLs per tab.

-- postdot:common
CREATE TABLE browser_views (
    scope_kind text NOT NULL CHECK (scope_kind IN ('conversation', 'project')),
    scope_id text NOT NULL,
    project_id text REFERENCES projects(id) ON DELETE CASCADE,
    user_id text REFERENCES "user"(id) ON DELETE CASCADE,
    active_ordinal integer,
    updated_at bigint NOT NULL,
    PRIMARY KEY (scope_kind, scope_id),
    CHECK (
        (scope_kind = 'project' AND project_id IS NOT NULL AND project_id = scope_id AND user_id IS NULL)
        OR (scope_kind = 'conversation' AND user_id IS NOT NULL)
    )
);

CREATE INDEX browser_views_project_idx ON browser_views (project_id);
CREATE INDEX browser_views_user_idx ON browser_views (user_id);

CREATE TABLE browser_tabs (
    scope_kind text NOT NULL CHECK (scope_kind IN ('conversation', 'project')),
    scope_id text NOT NULL,
    ordinal integer NOT NULL CHECK (ordinal > 0),
    project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    url text NOT NULL,
    title text NOT NULL DEFAULT '',
    last_active_at bigint NOT NULL,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL,
    PRIMARY KEY (scope_kind, scope_id, ordinal),
    FOREIGN KEY (scope_kind, scope_id) REFERENCES browser_views (scope_kind, scope_id) ON DELETE CASCADE
);

CREATE INDEX browser_tabs_recency_idx ON browser_tabs (scope_kind, scope_id, last_active_at, ordinal);

CREATE TABLE browser_tab_visits (
    scope_kind text NOT NULL,
    scope_id text NOT NULL,
    ordinal integer NOT NULL,
    position integer NOT NULL CHECK (position > 0),
    url text NOT NULL,
    title text NOT NULL DEFAULT '',
    created_at bigint NOT NULL,
    PRIMARY KEY (scope_kind, scope_id, ordinal, position),
    FOREIGN KEY (scope_kind, scope_id, ordinal)
        REFERENCES browser_tabs (scope_kind, scope_id, ordinal) ON DELETE CASCADE
);

-- postdot:sqlite
CREATE TRIGGER browser_views_conversation_delete BEFORE DELETE ON assistant_conversations
FOR EACH ROW BEGIN
    DELETE FROM browser_views
    WHERE scope_kind = 'conversation' AND scope_id = OLD.id AND user_id = OLD.user_id;
END;

-- postdot:postgres
CREATE FUNCTION browser_views_conversation_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM browser_views
    WHERE scope_kind = 'conversation' AND scope_id = OLD.id AND user_id = OLD.user_id;
    RETURN OLD;
END;
$$;

CREATE TRIGGER browser_views_conversation_delete BEFORE DELETE ON assistant_conversations
FOR EACH ROW EXECUTE FUNCTION browser_views_conversation_delete();
