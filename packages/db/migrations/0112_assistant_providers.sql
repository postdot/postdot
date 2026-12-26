-- OpenCode Models, OpenCode Go, Mistral and Meta as model providers of the Assistant.
--
-- 0015 named the providers a connection may have, so the new ones would trip its CHECK.
-- SQLite cannot alter a CHECK constraint: the table is rebuilt with its rows. PostgreSQL drops
-- and adds the widened constraint in place.
--
-- Expand-only: four values are allowed, nothing is rewritten.

-- postdot:sqlite
ALTER TABLE "assistant_provider_connections" RENAME TO "assistant_provider_connections_old";

CREATE TABLE "assistant_provider_connections" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"label" text NOT NULL DEFAULT '',
	"base_url" text NOT NULL DEFAULT '',
	"enabled" integer NOT NULL DEFAULT 1,
	"models_json" text NOT NULL DEFAULT '[]',
	"context_window" integer,
	"encryption_version" bigint,
	"encryption_key_id" text,
	"api_key_nonce" blob,
	"api_key_ciphertext" blob,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "assistant_provider_connections_provider_valid" CHECK("provider" IN ('openai-compatible', 'openai', 'anthropic', 'google', 'openrouter', 'opencode', 'opencode-go', 'mistral', 'meta')),
	CONSTRAINT "assistant_provider_connections_enabled_valid" CHECK("enabled" IN (0, 1))
);

INSERT INTO "assistant_provider_connections" SELECT * FROM "assistant_provider_connections_old";

DROP TABLE "assistant_provider_connections_old";

-- postdot:postgres
ALTER TABLE "assistant_provider_connections" DROP CONSTRAINT "assistant_provider_connections_provider_valid";

ALTER TABLE "assistant_provider_connections" ADD CONSTRAINT "assistant_provider_connections_provider_valid" CHECK("provider" IN ('openai-compatible', 'openai', 'anthropic', 'google', 'openrouter', 'opencode', 'opencode-go', 'mistral', 'meta'));
