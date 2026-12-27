-- Seven more model providers of the Assistant: DeepSeek, Groq, MiniMax, Kimi (Moonshot AI),
-- Vercel AI Gateway, xAI and Z.ai.
--
-- Same shape as 0112: SQLite rebuilds the table with its rows, PostgreSQL widens the CHECK in place.
--
-- Expand-only: seven values are allowed, nothing is rewritten.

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
	CONSTRAINT "assistant_provider_connections_provider_valid" CHECK("provider" IN ('openai-compatible', 'openai', 'anthropic', 'google', 'openrouter', 'opencode', 'opencode-go', 'mistral', 'meta', 'deepseek', 'groq', 'minimax', 'moonshotai', 'vercel-ai-gateway', 'xai', 'zai')),
	CONSTRAINT "assistant_provider_connections_enabled_valid" CHECK("enabled" IN (0, 1))
);

INSERT INTO "assistant_provider_connections" SELECT * FROM "assistant_provider_connections_old";

DROP TABLE "assistant_provider_connections_old";

-- postdot:postgres
ALTER TABLE "assistant_provider_connections" DROP CONSTRAINT "assistant_provider_connections_provider_valid";

ALTER TABLE "assistant_provider_connections" ADD CONSTRAINT "assistant_provider_connections_provider_valid" CHECK("provider" IN ('openai-compatible', 'openai', 'anthropic', 'google', 'openrouter', 'opencode', 'opencode-go', 'mistral', 'meta', 'deepseek', 'groq', 'minimax', 'moonshotai', 'vercel-ai-gateway', 'xai', 'zai'));
