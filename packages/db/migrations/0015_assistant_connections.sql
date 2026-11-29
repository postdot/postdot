-- postdot:common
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
	CONSTRAINT "assistant_provider_connections_provider_valid" CHECK("provider" IN ('openai-compatible', 'openai', 'anthropic', 'google', 'openrouter')),
	CONSTRAINT "assistant_provider_connections_enabled_valid" CHECK("enabled" IN (0, 1))
);

CREATE TABLE "installation_assistant_config" (
	"id" text PRIMARY KEY NOT NULL,
	"enabled" integer NOT NULL DEFAULT 0,
	"default_connection_id" text NOT NULL DEFAULT '',
	"default_model" text NOT NULL DEFAULT '',
	"max_running" integer NOT NULL DEFAULT 4,
	"max_turns" integer NOT NULL DEFAULT 12,
	"answer_timeout_seconds" integer NOT NULL DEFAULT 120,
	"retention_days" integer NOT NULL DEFAULT 90,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "installation_assistant_config_singleton" CHECK("id" = 'default'),
	CONSTRAINT "installation_assistant_config_enabled_valid" CHECK("enabled" IN (0, 1))
);

ALTER TABLE "assistant_conversations" ADD COLUMN "connection_id" text NOT NULL DEFAULT '';
ALTER TABLE "assistant_conversations" ADD COLUMN "reasoning_level" text;

ALTER TABLE "assistant_model_preferences" ADD COLUMN "connection_id" text NOT NULL DEFAULT '';
ALTER TABLE "assistant_model_preferences" ADD COLUMN "reasoning_level" text;

CREATE INDEX "assistant_conversations_connection_idx" ON "assistant_conversations" ("connection_id");
