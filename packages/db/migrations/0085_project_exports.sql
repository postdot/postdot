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
