-- A Google Drive media import outlives the request that started it: the
-- person chooses files at Google while the tab they left polls for copies
-- that stream in the background. Postdot runs several servers over one
-- PostgreSQL database, so the start, the return from Google and every poll
-- can land on different processes. The job therefore lives in a table both
-- servers share, claimed by the server that received Google's return under
-- a short advisory lock, with a heartbeat so a poll can settle the files
-- "try again" when the copying server stops. No grant is stored here, in
-- clear or encrypted: the copying server holds it in memory only and drops
-- it when its copies finish, so nothing in this table can be replayed as
-- Drive access. Rows are short-lived: waiting rows expire with the Google
-- flow and settled rows are pruned an hour after they finish.
--
-- postdot:common
CREATE TABLE media_drive_imports (
    id text PRIMARY KEY NOT NULL,
    project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    owner text,
    state text NOT NULL CHECK(state IN ('waiting','copying','done')),
    expires_at bigint NOT NULL,
    finished_at bigint,
    heartbeat_at bigint,
    files_json text NOT NULL
);
CREATE INDEX media_drive_imports_project ON media_drive_imports(project_id);
CREATE INDEX media_drive_imports_expires ON media_drive_imports(expires_at);
