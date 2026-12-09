-- API key use and the agent onboarding dismissal.
-- The apikey table already carries the plugin's request counters; this table records what
-- those counters cannot say: which client called last, and when the key was first used, so
-- Studio can confirm a quick-start connection the moment the agent calls. The dismissal row
-- is one per user and powers the "Connect your agent" pill across devices.
-- Expand-only: older releases ignore the new tables.

-- postdot:common
CREATE TABLE "api_key_usage" (
	"api_key_id" text PRIMARY KEY NOT NULL REFERENCES "apikey"(id) ON DELETE CASCADE,
	"last_used_at" bigint NOT NULL,
	"last_client" text NOT NULL,
	"first_used_at" bigint NOT NULL,
	"first_client" text NOT NULL
);

CREATE TABLE "agent_onboarding_dismissals" (
	"user_id" text PRIMARY KEY NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	"dismissed_at" bigint NOT NULL
);
