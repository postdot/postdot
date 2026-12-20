-- Per-row receipts for CSV imports, so a retried request can never create
-- the same post twice when the first response was lost.
--
-- One row per (project, import, source row). The client picks `import_id`
-- for one attempt at importing one file and resends the same file with the
-- same id to retry: a `succeeded` receipt replays its `post_id` instead of
-- creating another post, a `failed` receipt may be retried (with corrected
-- row content) under the same import id, and a fresh import id re-imports
-- the same file on purpose. `row_index` is the zero-based position of the
-- data row in the submitted CSV, header excluded.
--
-- An attempt holds the row under `ownership_token` with a short lease in
-- `lease_expires_at`. While the lease is live, another request for the same
-- row is told the row is in progress instead of duplicating it. Once the
-- lease lapses anyone may take the row over with a new token, and every
-- write after that (media-state touch, failure, success) is fenced by the
-- token, so a superseded attempt cannot clobber the newer owner. Success
-- is written by the post-creation transaction itself, in the same commit
-- as the post, its publications, jobs and audit events.
--
-- `expires_at` is the replay retention deadline, 30 days from the attempt
-- that last owned the row. After it passes the receipt no longer replays
-- and the row may be claimed again; expired rows are deleted by the purge
-- the import path runs. `post_id` stays null while in progress or failed.

-- postdot:common
CREATE TABLE "csv_import_receipts" (
	"project_id" text NOT NULL,
	"import_id" text NOT NULL,
	"row_index" bigint NOT NULL,
	"state" text DEFAULT 'in_progress' NOT NULL,
	"ownership_token" text NOT NULL,
	"post_id" text,
	"error" text,
	"lease_expires_at" bigint NOT NULL,
	"expires_at" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	PRIMARY KEY ("project_id", "import_id", "row_index"),
	CONSTRAINT "csv_import_receipts_state_valid" CHECK("csv_import_receipts"."state" in ('in_progress', 'succeeded', 'failed')),
	CONSTRAINT "csv_import_receipts_import_nonblank" CHECK(length(trim("csv_import_receipts"."import_id")) > 0),
	CONSTRAINT "csv_import_receipts_token_nonblank" CHECK(length(trim("csv_import_receipts"."ownership_token")) > 0),
	CONSTRAINT "csv_import_receipts_row_index_valid" CHECK("csv_import_receipts"."row_index" >= 0),
	CONSTRAINT "csv_import_receipts_lease_positive" CHECK("csv_import_receipts"."lease_expires_at" > 0),
	CONSTRAINT "csv_import_receipts_expiry_positive" CHECK("csv_import_receipts"."expires_at" > 0),
	CONSTRAINT "csv_import_receipts_succeeded_has_post" CHECK("csv_import_receipts"."state" <> 'succeeded' or "csv_import_receipts"."post_id" is not null)
);

CREATE INDEX "csv_import_receipts_expires_idx" ON "csv_import_receipts" ("expires_at");
