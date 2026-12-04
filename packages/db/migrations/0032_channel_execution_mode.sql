-- A channel's execution mode (published automatically or by hand) is independent of its
-- platform profile (GH #146). Expand-only: the previous release ignores the column, and a
-- channel it creates with a manual profile stays manual because manual profiles always win.
-- The view is recreated because PostgreSQL expands `c.*` when a view is created.

-- postdot:common
DROP VIEW project_channel_contexts;
ALTER TABLE channels ADD COLUMN execution_mode text NOT NULL DEFAULT 'automatic' CHECK (execution_mode IN ('automatic', 'manual'));
CREATE VIEW project_channel_contexts AS SELECT a.project_id,c.*,a.state AS attachment_state,a.revision AS attachment_revision FROM project_channel_attachments a JOIN channels c ON c.workspace_id=a.workspace_id AND c.id=a.channel_id;

-- postdot:sqlite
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
