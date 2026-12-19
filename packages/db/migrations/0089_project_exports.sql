-- Project archives: a request row that a leader-run job turns into a zip in the
-- media store, and the expiring link a person downloads it through.
--
-- `token` is the only way to read the archive without a session: it is random,
-- single-purpose, and the download answers 410 after `expires_at`. The row keeps
-- `bytes` so the list can show a size without touching storage, and `error` so a
-- failed archive says why instead of disappearing.
--
-- The archive key is written when the build finishes. `media_key` stays null
-- until then, which is what makes a queued request safe to retry: only a claimed
-- row with no key is rebuilt.
--
-- A build runs under a lease: `claim_token` names the one attempt that may
-- finish the row, and `lease_expires_at` is renewed by heartbeat while it
-- writes. A running row is reclaimable only once its lease has lapsed, so a
-- build longer than the lease window is never taken over from under itself.
-- Completion is fenced by the token, so a superseded attempt cannot overwrite
-- the row its replacement finished, and `expires_at` is rewritten from the
-- readiness time (`completed_at` plus the link window) when it does.
--
-- Every attempt writes one unique object key, recorded in
-- `project_export_cleanups` at claim time. Promotion to ready removes that
-- record in the same update that names the key; anything else (a failed or
-- abandoned attempt, an expired archive) stays queued there until the object
-- is deleted, with attempts counted, so storage cleanup survives a restart.

-- postdot:common
CREATE TABLE "project_exports" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"requested_by_user_id" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"token" text NOT NULL,
	"media_key" text,
	"bytes" bigint,
	"error" text,
	"created_at" bigint NOT NULL,
	"started_at" bigint,
	"claim_token" text,
	"lease_expires_at" bigint,
	"completed_at" bigint,
	"expires_at" bigint NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "project_exports_status_valid" CHECK("project_exports"."status" in ('queued', 'running', 'ready', 'failed')),
	CONSTRAINT "project_exports_token_nonblank" CHECK(length(trim("project_exports"."token")) > 0),
	CONSTRAINT "project_exports_expiry_positive" CHECK("project_exports"."expires_at" > 0)
);

CREATE UNIQUE INDEX "project_exports_token_uidx" ON "project_exports" ("token");

CREATE INDEX "project_exports_project_idx" ON "project_exports" ("project_id", "created_at");

CREATE INDEX "project_exports_due_idx" ON "project_exports" ("status", "created_at");

CREATE TABLE "project_export_cleanups" (
	"object_key" text PRIMARY KEY NOT NULL,
	"export_id" text NOT NULL,
	"attempts" bigint DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("export_id") REFERENCES "project_exports"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "project_export_cleanups_attempts_valid" CHECK("project_export_cleanups"."attempts" >= 0)
);

CREATE INDEX "project_export_cleanups_export_idx" ON "project_export_cleanups" ("export_id");

CREATE INDEX "project_export_cleanups_updated_idx" ON "project_export_cleanups" ("updated_at");
