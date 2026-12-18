-- Client groups: a workspace keeps a short list of clients (the people or brands an
-- agency runs several of), and a project can carry one client as a label. The
-- client is a filter and a grouping hint, never an ownership boundary: access still
-- stops at the workspace and the project.
--
-- `workspace_clients.color` is an avatar hue (0 to 359) from the same identity
-- palette the monogram avatars derive from a seed; null means "derive it".
--
-- `projects.client_id` is a plain single-column foreign key with ON DELETE SET NULL,
-- so deleting a client clears the label from its projects in the same step. A composite key over
-- (workspace_id, client_id) would also null the workspace on delete, which is why the
-- same-workspace match is enforced by the write path instead. The reference rides on
-- the new column because SQLite cannot add a foreign key to an existing table.
--
-- Expand-only: older releases ignore the table and the column.

-- postdot:common
CREATE TABLE "workspace_clients" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"color" bigint,
	"created_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	"updated_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "workspace_clients_name_nonblank" CHECK(length(trim("workspace_clients"."name")) > 0),
	CONSTRAINT "workspace_clients_normalized_name_nonblank" CHECK(length(trim("workspace_clients"."normalized_name")) > 0),
	CONSTRAINT "workspace_clients_name_length_valid" CHECK(length("workspace_clients"."name") <= 120 and length("workspace_clients"."normalized_name") <= 120),
	CONSTRAINT "workspace_clients_color_valid" CHECK("workspace_clients"."color" is null or ("workspace_clients"."color" >= 0 and "workspace_clients"."color" <= 359))
);

CREATE UNIQUE INDEX "workspace_clients_workspace_normalized_name_uidx" ON "workspace_clients" ("workspace_id","normalized_name");

CREATE INDEX "workspace_clients_workspace_created_idx" ON "workspace_clients" ("workspace_id","created_at","id");

-- postdot:sqlite
ALTER TABLE "projects" ADD "client_id" text REFERENCES "workspace_clients"("id") ON UPDATE no action ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE;

-- postdot:postgres
ALTER TABLE "projects" ADD "client_id" text REFERENCES "workspace_clients"("id") ON UPDATE no action ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE;

-- postdot:common
CREATE INDEX "projects_client_idx" ON "projects" ("workspace_id","client_id");
