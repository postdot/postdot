-- Review links without an approval request: a client review is separate from
-- team approval, so a link may be shared for any unpublished post, with or
-- without a pending approval request behind it. `request_id` becomes nullable:
-- when it is set the link is associated with that request for context, when it
-- is null the link stands on the post alone. A client decision never satisfies
-- team approval either way; it only records the reviewer's feedback on the post.
--
-- SQLite cannot drop a NOT NULL constraint, so the table is rebuilt with its
-- data and indexes (the 0011/0062 pattern); PostgreSQL alters the column.

-- postdot:sqlite
ALTER TABLE "publication_approval_review_links" RENAME TO "publication_approval_review_links_old";

CREATE TABLE "publication_approval_review_links" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"publication_id" text NOT NULL,
	"request_id" text,
	"reviewer_name" text NOT NULL,
	"reviewer_email" text,
	"token_hash" text NOT NULL,
	"expires_at" bigint NOT NULL,
	"draft_revision" bigint NOT NULL,
	"revoked_at" bigint,
	"revoked_by_actor_id" text,
	"decided_at" bigint,
	"decided_by_actor_id" text,
	"decision" text,
	"comment" text,
	"created_by_actor_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","publication_id") REFERENCES "publications"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","request_id") REFERENCES "publication_approval_requests"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","created_by_actor_id") REFERENCES "actors"("project_id","id") ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","decided_by_actor_id") REFERENCES "actors"("project_id","id") ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","revoked_by_actor_id") REFERENCES "actors"("project_id","id") ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "publication_approval_review_links_reviewer_name_valid" CHECK(length(trim("reviewer_name")) > 0 and length("reviewer_name") <= 120),
	CONSTRAINT "publication_approval_review_links_reviewer_email_valid" CHECK("reviewer_email" is null or (length(trim("reviewer_email")) > 3 and length("reviewer_email") <= 320)),
	CONSTRAINT "publication_approval_review_links_token_hash_valid" CHECK(length("token_hash") = 64),
	CONSTRAINT "publication_approval_review_links_draft_revision_positive" CHECK("draft_revision" > 0),
	CONSTRAINT "publication_approval_review_links_expiry_valid" CHECK("expires_at" > "created_at"),
	CONSTRAINT "publication_approval_review_links_revocation_valid" CHECK(("revoked_at" is null and "revoked_by_actor_id" is null) or ("revoked_at" is not null and "revoked_by_actor_id" is not null)),
	CONSTRAINT "publication_approval_review_links_decision_valid" CHECK(("decision" is null and "decided_at" is null and "decided_by_actor_id" is null and "comment" is null)
                or ("decision" = 'approved' and "decided_at" is not null and "decided_by_actor_id" is not null and "comment" is null)
                or ("decision" = 'changes_requested' and "decided_at" is not null and "decided_by_actor_id" is not null and length(trim("comment")) > 0))
);

INSERT INTO "publication_approval_review_links" SELECT * FROM "publication_approval_review_links_old";

DROP TABLE "publication_approval_review_links_old";

CREATE UNIQUE INDEX "publication_approval_review_links_token_hash_uidx" ON "publication_approval_review_links" ("token_hash");

CREATE INDEX "publication_approval_review_links_project_publication_idx" ON "publication_approval_review_links" ("project_id","publication_id","created_at");

CREATE INDEX "publication_approval_review_links_project_request_idx" ON "publication_approval_review_links" ("project_id","request_id","created_at");

-- postdot:postgres
ALTER TABLE "publication_approval_review_links" ALTER COLUMN "request_id" DROP NOT NULL;
