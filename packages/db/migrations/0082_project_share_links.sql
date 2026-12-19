-- Project share links (research-10 lot 3): a read-only public page a person
-- outside the project opens without an account — a planning calendar for one
-- project or for a workspace client's projects, or a branded report for a
-- client group over a chosen period.
--
-- A link carries one scope, never both: `project_id` alone for a project
-- calendar, or (`workspace_id`, `client_id`) for a client group. A report link
-- exists only on the client-group scope. The client group is the set of
-- projects in the workspace that carry the client label; the same-workspace
-- match is enforced by the write path, as with `projects.client_id`.
--
-- Only a SHA-256 hash of the token is stored, never the token itself: a
-- database copy cannot be replayed. `expires_at` null means the link does not
-- expire on its own; it still dies when revoked or when the member who
-- created it no longer holds the right that created it (the public page
-- rechecks that right on every open). `created_by_user_id` cascades on user
-- delete, so a departed member's links die with their account.
--
-- `include_drafts` is the sharer's opt-in to show undated drafts on a
-- calendar; it is always 0 on a report. `period_days` is the report's chosen
-- period length and is null on a calendar.
--
-- Expand-only: older releases ignore the table.

-- postdot:common
CREATE TABLE "project_share_links" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"project_id" text,
	"workspace_id" text,
	"client_id" text,
	"label" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" bigint,
	"include_drafts" bigint DEFAULT 0 NOT NULL,
	"period_days" bigint,
	"revoked_at" bigint,
	"revoked_by_user_id" text,
	"created_by_user_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("client_id") REFERENCES "workspace_clients"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "project_share_links_kind_valid" CHECK("kind" in ('calendar', 'report')),
	CONSTRAINT "project_share_links_scope_valid" CHECK(
		("project_id" is not null and "workspace_id" is null and "client_id" is null)
		or ("project_id" is null and "workspace_id" is not null and "client_id" is not null)),
	CONSTRAINT "project_share_links_report_scope_valid" CHECK("kind" <> 'report' or ("project_id" is null and "client_id" is not null)),
	CONSTRAINT "project_share_links_label_valid" CHECK(length(trim("label")) > 0 and length("label") <= 120),
	CONSTRAINT "project_share_links_token_hash_valid" CHECK(length("token_hash") = 64),
	CONSTRAINT "project_share_links_expiry_valid" CHECK("expires_at" is null or "expires_at" > "created_at"),
	CONSTRAINT "project_share_links_include_drafts_valid" CHECK("include_drafts" in (0, 1)),
	CONSTRAINT "project_share_links_report_no_drafts" CHECK("kind" <> 'report' or "include_drafts" = 0),
	CONSTRAINT "project_share_links_calendar_no_period" CHECK("kind" <> 'calendar' or "period_days" is null),
	CONSTRAINT "project_share_links_period_valid" CHECK("period_days" is null or "period_days" in (7, 30, 90)),
	CONSTRAINT "project_share_links_report_period_valid" CHECK("kind" <> 'report' or "period_days" is not null),
	CONSTRAINT "project_share_links_revocation_valid" CHECK(("revoked_at" is null and "revoked_by_user_id" is null) or ("revoked_at" is not null and "revoked_by_user_id" is not null))
);

CREATE UNIQUE INDEX "project_share_links_token_hash_uidx" ON "project_share_links" ("token_hash");

CREATE INDEX "project_share_links_project_idx" ON "project_share_links" ("project_id", "created_at");

CREATE INDEX "project_share_links_client_idx" ON "project_share_links" ("workspace_id", "client_id", "created_at");
