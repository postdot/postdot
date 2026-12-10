-- Project browser sessions (SPEC-022 PR 2). Numbered 0053: 0051 is the
-- onboarding checklist and 0052 is the update notice.
-- A browser sign-in belongs to a project, not a person: two projects never share
-- cookies, and a new conversation in the same project stays signed in.
-- The archive format (28 byte header, AES-256-GCM envelope, wrapped data key)
-- does not change; only the scope key does, from (user, profile name) to
-- (project, session name).
--
-- Existing per-user rows cannot be attributed to one project, so they are not
-- moved: one person's cookie jar must never silently become every project's.
-- Their archive ids are copied to browser_archive_purges so the sidecar
-- archives are deleted by the purge job, and the release note says what the
-- migration section of SPEC-022 says: the browser signs out once, sign in
-- again per project. The purge queue deliberately carries no copy of the
-- wrapped data key: sign-out destroys the key row first, and the sidecar
-- deletes an archive by id without decrypting it, so a fixed placeholder
-- key satisfies its session shape check.
--
-- assistant_browser_profiles is emptied but kept: dropping it in the same
-- release would break a rolling upgrade or a rollback to the previous
-- binary (which still reads and rotates that table). Drop it next release.
-- Rows with a null project are legacy migration purges; once their attempts
-- are capped they keep failed_at as the terminal record and never block.

-- postdot:common
CREATE TABLE project_browser_sessions (
    project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name text NOT NULL,
    archive_id text NOT NULL,
    encryption_version bigint NOT NULL,
    encryption_key_id text NOT NULL,
    nonce blob NOT NULL,
    ciphertext blob NOT NULL,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL,
    PRIMARY KEY (project_id, name)
);

CREATE UNIQUE INDEX project_browser_sessions_archive_id_uidx
    ON project_browser_sessions (archive_id);

CREATE TABLE browser_archive_purges (
    archive_id text PRIMARY KEY NOT NULL,
    project_id text,
    actor_user_id text,
    name text NOT NULL,
    cause text NOT NULL,
    attempts bigint NOT NULL DEFAULT 0,
    last_error text,
    failed_at bigint,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL
);

INSERT INTO browser_archive_purges (
    archive_id, project_id, actor_user_id, name, cause, attempts, created_at, updated_at
)
SELECT archive_id, NULL, NULL, profile_name, 'profile_migration', 0, created_at, updated_at
FROM assistant_browser_profiles;

DELETE FROM assistant_browser_profiles;
