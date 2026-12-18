-- Review links: a client or stakeholder without a Postdot account reviews one
-- publication and approves it or asks for changes, through an expiring link.
--
-- A link belongs to one pending approval request, so its decision lands where a
-- member decision lands. Several links may exist per request, each with the
-- name the editor typed, an optional email used only for display, an expiry and
-- the draft revision the reviewer saw. Only a SHA-256 hash of the token is
-- stored, never the token itself: a database copy cannot be replayed.
--
-- A link is dead once it expires, is revoked, has decided, or the request it
-- points at stopped waiting. `draft_revision` repeats the request's revision at
-- creation time; a post edited afterwards answers "this post changed since the
-- link was sent" instead of showing stale content.
--
-- The reviewer is recorded as an actor so the approval request keeps its usual
-- foreign key on the decision. That actor holds no user id beyond the link's own
-- handle and can never sign in.
--
-- Expand-only: older releases ignore the table.

-- postdot:common
CREATE TABLE "publication_approval_review_links" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"publication_id" text NOT NULL,
	"request_id" text NOT NULL,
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

CREATE UNIQUE INDEX "publication_approval_review_links_token_hash_uidx" ON "publication_approval_review_links" ("token_hash");

CREATE INDEX "publication_approval_review_links_project_publication_idx" ON "publication_approval_review_links" ("project_id","publication_id","created_at");

CREATE INDEX "publication_approval_review_links_project_request_idx" ON "publication_approval_review_links" ("project_id","request_id","created_at");
