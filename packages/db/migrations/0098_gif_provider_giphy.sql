-- GIPHY as a second GIF search provider.
--
-- The provider an installation searches with lives beside its key in the
-- encrypted settings record, so no table changes. A publication already pins
-- the provider of the GIF it carries, and 0079 allowed only Klipy there; a
-- GIPHY reference written at schedule time would have tripped that CHECK.
--
-- SQLite cannot alter a CHECK constraint, so the table is rebuilt with its
-- rows; PostgreSQL drops and re-adds the widened constraint in place.
--
-- Expand-only: the new value is merely allowed, nothing is rewritten, and the
-- previous release keeps publishing from rows it wrote itself.

-- postdot:sqlite
ALTER TABLE "publication_gifs" RENAME TO "publication_gifs_old";

CREATE TABLE "publication_gifs" (
	"publication_id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"gif_id" text NOT NULL,
	"url" text NOT NULL,
	"title" text NOT NULL,
	"preview_url" text NOT NULL,
	"width" bigint,
	"height" bigint,
	"delivery" text NOT NULL,
	"omitted_reason" text,
	"created_at" bigint NOT NULL,
	FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "publication_gifs_provider_valid" CHECK("provider" in ('klipy', 'giphy')),
	CONSTRAINT "publication_gifs_delivery_valid" CHECK("delivery" in ('link', 'reupload', 'omitted')),
	CONSTRAINT "publication_gifs_omitted_reason_valid" CHECK(("delivery" = 'omitted' and "omitted_reason" is not null)
		or ("delivery" <> 'omitted' and "omitted_reason" is null)),
	CONSTRAINT "publication_gifs_size_valid" CHECK(("width" is null or "width" > 0) and ("height" is null or "height" > 0))
);

INSERT INTO "publication_gifs" SELECT * FROM "publication_gifs_old";

DROP TABLE "publication_gifs_old";

-- postdot:postgres
ALTER TABLE "publication_gifs" DROP CONSTRAINT "publication_gifs_provider_valid";

ALTER TABLE "publication_gifs" ADD CONSTRAINT "publication_gifs_provider_valid" CHECK("publication_gifs"."provider" in ('klipy', 'giphy'));
