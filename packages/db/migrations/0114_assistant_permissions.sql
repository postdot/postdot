-- What a person lets the Assistant do in a project without asking (SPEC-019).
--
-- One row per family the person chose something for; no row means where everybody starts. `holder`
-- says who the permission is given to. Today it is always the Assistant of the person.
--
-- Expand-only: older releases ignore the table and ask as they did.

-- postdot:common
CREATE TABLE "assistant_permissions" (
	"user_id" text NOT NULL,
	"project_id" text NOT NULL,
	"holder" text NOT NULL DEFAULT 'assistant',
	"family" text NOT NULL,
	"choice" text NOT NULL,
	"chosen_at" bigint NOT NULL,
	PRIMARY KEY("user_id", "project_id", "holder", "family"),
	CONSTRAINT "assistant_permissions_choice_valid" CHECK("choice" IN ('ask', 'alone')),
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "assistant_permissions_project_idx" ON "assistant_permissions" ("project_id");
