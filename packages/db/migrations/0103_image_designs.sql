-- Image designs: what the image editor keeps to be continued or started from again, apart
-- from the pictures it exports (SPEC-027).
--
-- `document_json` is the editor's document. `image_design_media` lists the pictures it uses,
-- rewritten with every save, so that the media library can refuse to delete one of them
-- without reading every document. `preview` is a small JPEG, PNG or WebP drawn by the client
-- that saved, in base64: a few kilobytes that live and die with the row.
--
-- Expand-only: older releases ignore both new tables, which is the safe direction for a
-- rolling upgrade.

-- postdot:common
CREATE TABLE "image_designs" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"document_json" text NOT NULL,
	"preview" text,
	"is_template" integer NOT NULL DEFAULT 0,
	"revision" integer NOT NULL DEFAULT 1,
	"created_by" text,
	"updated_by" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "image_designs_name_length" CHECK(length("name") BETWEEN 1 AND 120),
	CONSTRAINT "image_designs_is_template_valid" CHECK("is_template" IN (0, 1)),
	FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE set null,
	FOREIGN KEY ("updated_by") REFERENCES "user"("id") ON DELETE set null,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "image_designs_project_updated_idx" ON "image_designs" ("project_id", "updated_at");

CREATE TABLE "image_design_media" (
	"design_id" text NOT NULL,
	"project_id" text NOT NULL,
	"asset_id" text NOT NULL,
	PRIMARY KEY ("design_id", "asset_id"),
	FOREIGN KEY ("design_id") REFERENCES "image_designs"("id") ON DELETE cascade,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "image_design_media_asset_idx" ON "image_design_media" ("project_id", "asset_id");
