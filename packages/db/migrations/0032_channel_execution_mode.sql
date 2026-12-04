-- A channel's execution mode (published automatically or by hand) is independent of its
-- platform profile (GH #146). Expand-only: the previous release ignores the column, and a
-- channel it creates with a manual profile stays manual because manual profiles always win.
-- Keep the existing PostgreSQL view and append the new column so grants and dependent views
-- survive. SQLite expands the original channels wildcard and needs the same column order.

-- postdot:common
ALTER TABLE channels ADD COLUMN execution_mode text NOT NULL DEFAULT 'automatic' CHECK (execution_mode IN ('automatic', 'manual'));

-- postdot:postgres
CREATE OR REPLACE VIEW project_channel_contexts AS
SELECT a.project_id,c.id,c.workspace_id,c.name,c.profile_version_id,c.state,c.archived_at,
       c.revision,c.created_at,c.updated_at,c.destination_revision,c.destination_identity_json,
       c.website_url,c.image_url,c.image_source,a.state AS attachment_state,
       a.revision AS attachment_revision,c.execution_mode
FROM project_channel_attachments a JOIN channels c ON c.workspace_id=a.workspace_id AND c.id=a.channel_id;

-- postdot:sqlite
DROP VIEW project_channel_contexts;
CREATE VIEW project_channel_contexts AS
SELECT a.project_id,c.id,c.workspace_id,c.name,c.profile_version_id,c.state,c.archived_at,
       c.revision,c.created_at,c.updated_at,c.destination_revision,c.destination_identity_json,
       c.website_url,c.image_url,c.image_source,a.state AS attachment_state,
       a.revision AS attachment_revision,c.execution_mode
FROM project_channel_attachments a JOIN channels c ON c.workspace_id=a.workspace_id AND c.id=a.channel_id;

UPDATE channels SET execution_mode = 'manual'
WHERE EXISTS (
    SELECT 1 FROM channel_profile_versions p
    WHERE p.workspace_id = channels.workspace_id
      AND p.channel_id = channels.id
      AND p.id = channels.profile_version_id
      AND json_extract(p.profile_json, '$.execution.kind') = 'manual'
);

-- postdot:postgres
UPDATE channels SET execution_mode = 'manual'
WHERE EXISTS (
    SELECT 1 FROM channel_profile_versions p
    WHERE p.workspace_id = channels.workspace_id
      AND p.channel_id = channels.id
      AND p.id = channels.profile_version_id
      AND p.profile_json::jsonb -> 'execution' ->> 'kind' = 'manual'
);

-- Old binaries see a platform profile and can otherwise create an automatic publication or
-- publisher for a channel created or converted by a newer binary during a rolling update.

-- postdot:sqlite
CREATE TRIGGER manual_channel_publication_insert BEFORE INSERT ON publications
WHEN NEW.delivery_mode = 'automatic'
 AND EXISTS (SELECT 1 FROM channels WHERE id = NEW.channel_id AND execution_mode = 'manual')
BEGIN SELECT RAISE(ABORT, 'A channel published by hand cannot publish automatically'); END;

CREATE TRIGGER manual_channel_publication_update BEFORE UPDATE OF delivery_mode, channel_id ON publications
WHEN NEW.delivery_mode = 'automatic'
 AND EXISTS (SELECT 1 FROM channels WHERE id = NEW.channel_id AND execution_mode = 'manual')
BEGIN SELECT RAISE(ABORT, 'A channel published by hand cannot publish automatically'); END;

CREATE TRIGGER manual_channel_publisher_insert BEFORE INSERT ON publishers
WHEN EXISTS (SELECT 1 FROM channels WHERE id = NEW.channel_id AND execution_mode = 'manual')
BEGIN SELECT RAISE(ABORT, 'A channel published by hand cannot have a publisher'); END;

CREATE TRIGGER manual_channel_publisher_connection_insert BEFORE INSERT ON publisher_connections
WHEN EXISTS (
    SELECT 1 FROM publishers JOIN channels ON channels.id = publishers.channel_id
    WHERE publishers.id = NEW.publisher_id AND channels.execution_mode = 'manual'
)
BEGIN SELECT RAISE(ABORT, 'A channel published by hand cannot have a publisher'); END;

-- postdot:postgres
CREATE FUNCTION enforce_manual_channel_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.delivery_mode = 'automatic'
       AND EXISTS (SELECT 1 FROM channels WHERE id = NEW.channel_id AND execution_mode = 'manual')
    THEN
        RAISE EXCEPTION 'A channel published by hand cannot publish automatically' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION enforce_manual_channel_publisher() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM channels WHERE id = NEW.channel_id AND execution_mode = 'manual')
    THEN
        RAISE EXCEPTION 'A channel published by hand cannot have a publisher' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION enforce_manual_channel_publisher_connection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM publishers JOIN channels ON channels.id = publishers.channel_id
        WHERE publishers.id = NEW.publisher_id AND channels.execution_mode = 'manual'
    )
    THEN
        RAISE EXCEPTION 'A channel published by hand cannot have a publisher' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER manual_channel_publication_insert BEFORE INSERT ON publications
FOR EACH ROW EXECUTE FUNCTION enforce_manual_channel_publication();

CREATE TRIGGER manual_channel_publication_update BEFORE UPDATE OF delivery_mode, channel_id ON publications
FOR EACH ROW EXECUTE FUNCTION enforce_manual_channel_publication();

CREATE TRIGGER manual_channel_publisher_insert BEFORE INSERT ON publishers
FOR EACH ROW EXECUTE FUNCTION enforce_manual_channel_publisher();

CREATE TRIGGER manual_channel_publisher_connection_insert BEFORE INSERT ON publisher_connections
FOR EACH ROW EXECUTE FUNCTION enforce_manual_channel_publisher_connection();
