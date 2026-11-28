-- postdot:common
CREATE TABLE "installation_transcription_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"encryption_version" bigint NOT NULL,
	"encryption_key_id" text NOT NULL,
	"nonce" blob NOT NULL,
	"ciphertext" blob NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "installation_transcription_settings_singleton" CHECK("id" = 'default')
);
