-- One-time links that let a person connect an account without a Postdot session.
--
-- An agent, the CLI or the phone asks for the link; whoever opens it approves at the provider.
-- Only digests of the token and of the browser that pressed the button are stored. The link dies
-- with the person or the API key that asked for it.
--
-- Expand-only: a new table the previous release ignores.

-- postdot:common
CREATE TABLE "channel_connection_links" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"input_json" text NOT NULL,
	"created_by_user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"api_key_id" text REFERENCES "apikey"("id") ON DELETE CASCADE,
	"token_digest" text NOT NULL,
	"browser_digest" text,
	"attempt_id" text,
	"last_outcome" text,
	"connected_at" bigint,
	"expires_at" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	FOREIGN KEY ("project_id","channel_id") REFERENCES project_channel_attachments(project_id,channel_id) ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "channel_connection_links_provider_nonblank" CHECK(length(trim("provider_id")) > 0),
	CONSTRAINT "channel_connection_links_token_digest_length" CHECK(length("token_digest") = 64),
	CONSTRAINT "channel_connection_links_time_valid" CHECK("expires_at" > "created_at")
);

CREATE UNIQUE INDEX "channel_connection_links_token_uidx" ON "channel_connection_links" ("token_digest");

CREATE INDEX "channel_connection_links_channel_idx" ON "channel_connection_links" ("project_id", "channel_id");

CREATE INDEX "channel_connection_links_expires_idx" ON "channel_connection_links" ("expires_at");
