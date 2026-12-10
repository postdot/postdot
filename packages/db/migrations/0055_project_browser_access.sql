-- Project browser access (SPEC-022 PR 5).
--
-- One installation setting decides who may open a project's browser: the
-- default 'editors' admits editors and owners, 'owners' narrows it to project
-- owners. It is runtime configuration, so POSTDOT_BROWSER_ACCESS only seeds the
-- first value until an administrator saves one from Studio, the API, MCP or the
-- CLI.
--
-- Scope is 'installation' today (scope_id = 'default'); the composite primary
-- key allows a future release to narrow the setting to specific projects
-- without rewriting this table. Expand-only: older releases ignore it.

-- postdot:common
CREATE TABLE installation_browser_access (
    scope_type text NOT NULL,
    scope_id text NOT NULL,
    access text NOT NULL,
    updated_at bigint NOT NULL,
    PRIMARY KEY (scope_type, scope_id),
    CONSTRAINT installation_browser_access_scope_type_valid CHECK (scope_type in ('installation')),
    CONSTRAINT installation_browser_access_level_valid CHECK (access in ('editors', 'owners'))
);
