-- postdot:common
CREATE TABLE "installation_assistant_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"encryption_version" bigint NOT NULL,
	"encryption_key_id" text NOT NULL,
	"nonce" blob NOT NULL,
	"ciphertext" blob NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "installation_assistant_settings_singleton" CHECK("id" = 'default')
);

CREATE TABLE "assistant_people" (
	"user_id" text PRIMARY KEY NOT NULL,
	"api_key_id" text NOT NULL,
	"encryption_version" bigint NOT NULL,
	"encryption_key_id" text NOT NULL,
	"nonce" blob NOT NULL,
	"ciphertext" blob NOT NULL,
	"created_at" bigint NOT NULL,
	"last_active_at" bigint NOT NULL,
	CONSTRAINT "assistant_people_api_key_nonblank" CHECK(length(trim("api_key_id")) > 0),
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "assistant_people_last_active_idx" ON "assistant_people" ("last_active_at");
