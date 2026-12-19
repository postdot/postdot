-- Scheduled engagement collection and the reads the Performance dashboard needs.
--
-- Engagement used to arrive only when a person pressed Refresh, so a period comparison
-- compared refresh luck. These tables hold the installation setting for the collection
-- ladder and the per-channel opt-out; the ladder itself lives in packages/core so the API,
-- MCP and the CLI read the same steps.
--
-- Expand-only: older releases ignore the new tables and the new indexes.

-- postdot:common
CREATE TABLE "installation_analytics_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"collection_enabled" bigint DEFAULT 1 NOT NULL,
	"cadence_steps" text,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "installation_analytics_settings_id_valid" CHECK ("id" = 'default'),
	CONSTRAINT "installation_analytics_settings_collection_enabled_valid" CHECK ("collection_enabled" in (0, 1))
);

CREATE TABLE "channel_analytics_settings" (
	"channel_id" text PRIMARY KEY NOT NULL,
	"collection_enabled" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "channel_analytics_settings_collection_enabled_valid" CHECK ("collection_enabled" in (0, 1)),
	FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

-- A workspace view groups publications by project and period; the workspace read walks
-- every project of the workspace, so the period filter needs its own index.
CREATE INDEX "publications_project_state_published_at_idx" ON "publications" ("project_id","state","published_at");

-- Engagement history reads observations by collection time, not only by entity.
CREATE INDEX "provider_analytics_observations_project_type_fetched_idx" ON "provider_analytics_observations" ("project_id","postdot_entity_type","fetched_at");
