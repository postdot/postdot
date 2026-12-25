-- The public page of links of a project (SPEC-028).
--
-- `links_pages` holds one row per project from the first time something is saved. The name is
-- what follows `/l/` and is unique in the installation; it stays null until an owner chooses
-- one. `published_at` is the first time visitors could open the page.
-- `links_page_former_names` keeps a name left behind for the same project until `expires_at`,
-- so that a printed address still leads to the page.
--
-- Expand-only: older releases ignore both new tables.

-- postdot:common
CREATE TABLE "links_pages" (
	"project_id" text PRIMARY KEY NOT NULL,
	"name" text,
	"enabled" integer NOT NULL DEFAULT 0,
	"published_at" bigint,
	"content_json" text NOT NULL,
	"revision" integer NOT NULL DEFAULT 1,
	"created_by" text,
	"updated_by" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "links_pages_name_length" CHECK("name" IS NULL OR length("name") BETWEEN 3 AND 40),
	CONSTRAINT "links_pages_enabled_valid" CHECK("enabled" IN (0, 1)),
	CONSTRAINT "links_pages_enabled_named" CHECK("enabled" = 0 OR "name" IS NOT NULL),
	FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE set null,
	FOREIGN KEY ("updated_by") REFERENCES "user"("id") ON DELETE set null,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE UNIQUE INDEX "links_pages_name_uidx" ON "links_pages" ("name");

CREATE TABLE "links_page_former_names" (
	"name" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"expires_at" bigint NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "links_page_former_names_project_idx" ON "links_page_former_names" ("project_id");
