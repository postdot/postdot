-- Project feeds: an RSS or Atom URL the installation polls and turns into
-- draft posts. Off by default at installation and project level, so an upgrade
-- never starts reaching out to the network on its own.
--
-- Items are deduplicated per feed by guid and by link. Both carry a NOT NULL
-- default and their unique indexes are partial, so an item without a guid or a
-- link never blocks the next one on SQLite and PostgreSQL alike. `post_id` records the draft the item produced, and
-- `seen_at` keeps the assistant's read tool ordered. `next_poll_at` carries the
-- backoff of a feed that failed, so a broken URL cannot cost a request a tick.
-- A feed keeps its conditional-GET validators so a quiet feed answers 304.

-- postdot:common
CREATE TABLE "feed_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"enabled" integer DEFAULT 0 NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "feed_settings_singleton" CHECK("feed_settings"."id" = 'installation'),
	CONSTRAINT "feed_settings_enabled_boolean" CHECK("feed_settings"."enabled" in (0, 1))
);

CREATE TABLE "project_feed_settings" (
	"project_id" text PRIMARY KEY NOT NULL,
	"enabled" integer DEFAULT 0 NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "project_feed_settings_enabled_boolean" CHECK("project_feed_settings"."enabled" in (0, 1))
);

CREATE TABLE "project_feeds" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"url" text NOT NULL,
	"title" text,
	"channel_set_id" text,
	"created_by_actor_id" text NOT NULL,
	"enabled" integer DEFAULT 1 NOT NULL,
	"etag" text,
	"last_modified" text,
	"last_polled_at" bigint,
	"next_poll_at" bigint,
	"consecutive_failures" bigint DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","created_by_actor_id") REFERENCES "actors"("project_id","id") ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "project_feeds_enabled_boolean" CHECK("project_feeds"."enabled" in (0, 1)),
	CONSTRAINT "project_feeds_url_nonblank" CHECK(length(trim("project_feeds"."url")) > 0),
	CONSTRAINT "project_feeds_failures_non_negative" CHECK("project_feeds"."consecutive_failures" >= 0)
);

CREATE UNIQUE INDEX "project_feeds_project_id_id_uidx" ON "project_feeds" ("project_id", "id");

CREATE UNIQUE INDEX "project_feeds_project_url_uidx" ON "project_feeds" ("project_id", "url");

CREATE INDEX "project_feeds_project_idx" ON "project_feeds" ("project_id", "created_at");

CREATE INDEX "project_feeds_due_idx" ON "project_feeds" ("enabled", "next_poll_at");

CREATE TABLE "project_feed_items" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"feed_id" text NOT NULL,
	"guid" text DEFAULT '' NOT NULL,
	"link" text DEFAULT '' NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"published_at" bigint,
	"seen_at" bigint NOT NULL,
	"post_id" text,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","feed_id") REFERENCES "project_feeds"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "project_feed_items_title_nonblank" CHECK(length(trim("project_feed_items"."title")) > 0)
);

CREATE UNIQUE INDEX "project_feed_items_feed_guid_uidx" ON "project_feed_items" ("feed_id", "guid") WHERE "guid" <> '';

CREATE UNIQUE INDEX "project_feed_items_feed_link_uidx" ON "project_feed_items" ("feed_id", "link") WHERE "link" <> '';

CREATE INDEX "project_feed_items_project_seen_idx" ON "project_feed_items" ("project_id", "seen_at");

CREATE INDEX "project_feed_items_post_idx" ON "project_feed_items" ("post_id");
