-- Composer writing help: installation switch, per-person opt-out and the usage counter.
--
-- The switch starts off: an administrator turns writing help on beside the assistant
-- settings, and only then does the composer offer its spark actions. Each person can
-- opt out for themselves. The usage counter holds one row per action name, never the
-- texts that were proposed, so the installation can see how much the feature is used
-- without storing anyone's drafts. Expand-only: the previous release ignores these tables.

-- postdot:common
CREATE TABLE "installation_composer_assist_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"enabled" bigint DEFAULT 0 NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "installation_composer_assist_settings_singleton" CHECK("id" = 'default'),
	CONSTRAINT "installation_composer_assist_settings_enabled_valid" CHECK("enabled" in (0, 1))
);

CREATE TABLE "assistant_composer_preferences" (
	"user_id" text PRIMARY KEY NOT NULL,
	"opted_out" bigint DEFAULT 0 NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "assistant_composer_preferences_opted_out_valid" CHECK("opted_out" in (0, 1))
);

CREATE TABLE "assistant_composer_usage" (
	"action" text PRIMARY KEY NOT NULL,
	"count" bigint DEFAULT 0 NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "assistant_composer_usage_count_valid" CHECK("count" >= 0)
);
