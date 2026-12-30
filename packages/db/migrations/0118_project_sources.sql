-- postdot:common
CREATE TABLE "project_sources" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"address" text,
	"media_asset_id" text,
	"credential_id" text,
	"state" text DEFAULT 'reading' NOT NULL,
	"failure_reason" text,
	"etag" text,
	"last_modified" text,
	"last_read_at" bigint,
	"next_refresh_at" bigint,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"document_count" integer DEFAULT 0 NOT NULL,
	"total_bytes" integer DEFAULT 0 NOT NULL,
	"created_by_actor_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "project_sources_kind_valid" CHECK("project_sources"."kind" IN ('site', 'page', 'repository', 'file', 'note')),
	CONSTRAINT "project_sources_state_valid" CHECK("project_sources"."state" IN ('reading', 'ready', 'partly_read', 'failed')),
	CONSTRAINT "project_sources_name_nonblank" CHECK(length(trim("project_sources"."name")) > 0),
	CONSTRAINT "project_sources_failures_non_negative" CHECK("project_sources"."consecutive_failures" >= 0),
	CONSTRAINT "project_sources_document_count_non_negative" CHECK("project_sources"."document_count" >= 0),
	CONSTRAINT "project_sources_total_bytes_non_negative" CHECK("project_sources"."total_bytes" >= 0)
);

CREATE UNIQUE INDEX "project_sources_project_id_id_uidx" ON "project_sources" ("project_id", "id");
CREATE INDEX "project_sources_project_idx" ON "project_sources" ("project_id", "created_at");
CREATE INDEX "project_sources_due_idx" ON "project_sources" ("next_refresh_at");

CREATE TABLE "project_source_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"source_id" text NOT NULL,
	"path" text NOT NULL,
	"address" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"terms" text NOT NULL,
	"char_count" integer DEFAULT 0 NOT NULL,
	"byte_size" integer DEFAULT 0 NOT NULL,
	"etag" text,
	"last_modified" text,
	"content_hash" text NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("project_id", "source_id") REFERENCES "project_sources"("project_id", "id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "project_source_documents_path_nonblank" CHECK(length(trim("project_source_documents"."path")) > 0),
	CONSTRAINT "project_source_documents_char_count_non_negative" CHECK("project_source_documents"."char_count" >= 0),
	CONSTRAINT "project_source_documents_byte_size_non_negative" CHECK("project_source_documents"."byte_size" >= 0)
);

CREATE UNIQUE INDEX "project_source_documents_source_path_uidx" ON "project_source_documents" ("source_id", "path");
CREATE INDEX "project_source_documents_project_idx" ON "project_source_documents" ("project_id", "source_id");

-- postdot:sqlite
CREATE VIRTUAL TABLE project_source_documents_fts USING fts5(
    terms, content='project_source_documents', tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER project_source_documents_fts_insert AFTER INSERT ON project_source_documents BEGIN
    INSERT INTO project_source_documents_fts (rowid, terms) VALUES (new.rowid, new.terms);
END;

CREATE TRIGGER project_source_documents_fts_delete AFTER DELETE ON project_source_documents BEGIN
    INSERT INTO project_source_documents_fts (project_source_documents_fts, rowid, terms)
    VALUES ('delete', old.rowid, old.terms);
END;

CREATE TRIGGER project_source_documents_fts_update AFTER UPDATE ON project_source_documents BEGIN
    INSERT INTO project_source_documents_fts (project_source_documents_fts, rowid, terms)
    VALUES ('delete', old.rowid, old.terms);
    INSERT INTO project_source_documents_fts (rowid, terms) VALUES (new.rowid, new.terms);
END;

-- postdot:postgres
CREATE INDEX project_source_documents_fts_idx ON project_source_documents USING gin (to_tsvector('simple', terms));
