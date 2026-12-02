-- Add YouTube to the existing confidential provider application contract.
-- postdot:sqlite
CREATE TABLE "provider_application_configurations_new" (
	"id" text PRIMARY KEY NOT NULL,
	"provider_id" text NOT NULL,
	"name" text NOT NULL,
	"client_id" text,
	"client_metadata_url" text,
	"handle_resolver" text,
	"state" text DEFAULT 'active' NOT NULL,
	"is_default" bigint DEFAULT 0 NOT NULL,
	"created_by_user_id" text NOT NULL,
	"encryption_version" bigint,
	"encryption_key_id" text,
	"client_secret_ciphertext" blob,
	"client_secret_nonce" blob,
	"created_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	"updated_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "provider_application_configurations_provider_valid" CHECK("provider_application_configurations_new"."provider_id" in ('linkedin', 'bluesky', 'x', 'facebook', 'instagram', 'youtube')),
	CONSTRAINT "provider_application_configurations_name_nonblank" CHECK(length(trim("provider_application_configurations_new"."name")) > 0),
	CONSTRAINT "provider_application_configurations_state_valid" CHECK("provider_application_configurations_new"."state" in ('active', 'disabled')),
	CONSTRAINT "provider_application_configurations_shape_valid" CHECK((
                "provider_application_configurations_new"."provider_id" in ('linkedin', 'x', 'facebook', 'instagram', 'youtube')
                and "provider_application_configurations_new"."client_id" is not null
                and length(trim("provider_application_configurations_new"."client_id")) > 0
                and "provider_application_configurations_new"."client_metadata_url" is null
                and "provider_application_configurations_new"."handle_resolver" is null
                and "provider_application_configurations_new"."encryption_version" is not null
                and "provider_application_configurations_new"."encryption_key_id" is not null
                and "provider_application_configurations_new"."client_secret_ciphertext" is not null
                and "provider_application_configurations_new"."client_secret_nonce" is not null
            ) or (
                "provider_application_configurations_new"."provider_id" = 'bluesky'
                and "provider_application_configurations_new"."client_id" is null
                and ("provider_application_configurations_new"."client_metadata_url" is null or length(trim("provider_application_configurations_new"."client_metadata_url")) > 0)
                and "provider_application_configurations_new"."handle_resolver" is not null
                and length(trim("provider_application_configurations_new"."handle_resolver")) > 0
                and "provider_application_configurations_new"."encryption_version" is null
                and "provider_application_configurations_new"."encryption_key_id" is null
                and "provider_application_configurations_new"."client_secret_ciphertext" is null
                and "provider_application_configurations_new"."client_secret_nonce" is null
            )),
	CONSTRAINT "provider_application_configurations_encryption_version_valid" CHECK(("provider_application_configurations_new"."encryption_version" is null and "provider_application_configurations_new"."encryption_key_id" is null)
                or ("provider_application_configurations_new"."encryption_version" > 0 and "provider_application_configurations_new"."encryption_key_id" is not null
                    and length(trim("provider_application_configurations_new"."encryption_key_id")) > 0)),
	CONSTRAINT "provider_application_configurations_secret_envelope_valid" CHECK(("provider_application_configurations_new"."client_secret_ciphertext" is null and "provider_application_configurations_new"."client_secret_nonce" is null)
                or ("provider_application_configurations_new"."client_secret_ciphertext" is not null
                    and length("provider_application_configurations_new"."client_secret_ciphertext") > 16
                    and "provider_application_configurations_new"."client_secret_nonce" is not null
                    and length("provider_application_configurations_new"."client_secret_nonce") = 12))
);

INSERT INTO "provider_application_configurations_new" SELECT * FROM "provider_application_configurations";
DROP TABLE "provider_application_configurations";
ALTER TABLE "provider_application_configurations_new" RENAME TO "provider_application_configurations";

CREATE UNIQUE INDEX "provider_application_configurations_provider_default_uidx" ON "provider_application_configurations" ("provider_id") WHERE "provider_application_configurations"."is_default" = 1;

CREATE UNIQUE INDEX "provider_application_configurations_provider_id_id_uidx" ON "provider_application_configurations" ("provider_id","id");

CREATE INDEX "provider_application_configurations_provider_state_idx" ON "provider_application_configurations" ("provider_id","state");

-- postdot:postgres
ALTER TABLE "provider_application_configurations"
    DROP CONSTRAINT "provider_application_configurations_provider_valid",
    ADD CONSTRAINT "provider_application_configurations_provider_valid" CHECK("provider_application_configurations"."provider_id" in ('linkedin', 'bluesky', 'x', 'facebook', 'instagram', 'youtube'));

ALTER TABLE "provider_application_configurations"
    DROP CONSTRAINT "provider_application_configurations_shape_valid",
    ADD CONSTRAINT "provider_application_configurations_shape_valid" CHECK((
                "provider_application_configurations"."provider_id" in ('linkedin', 'x', 'facebook', 'instagram', 'youtube')
                and "provider_application_configurations"."client_id" is not null
                and length(trim("provider_application_configurations"."client_id")) > 0
                and "provider_application_configurations"."client_metadata_url" is null
                and "provider_application_configurations"."handle_resolver" is null
                and "provider_application_configurations"."encryption_version" is not null
                and "provider_application_configurations"."encryption_key_id" is not null
                and "provider_application_configurations"."client_secret_ciphertext" is not null
                and "provider_application_configurations"."client_secret_nonce" is not null
            ) or (
                "provider_application_configurations"."provider_id" = 'bluesky'
                and "provider_application_configurations"."client_id" is null
                and ("provider_application_configurations"."client_metadata_url" is null or length(trim("provider_application_configurations"."client_metadata_url")) > 0)
                and "provider_application_configurations"."handle_resolver" is not null
                and length(trim("provider_application_configurations"."handle_resolver")) > 0
                and "provider_application_configurations"."encryption_version" is null
                and "provider_application_configurations"."encryption_key_id" is null
                and "provider_application_configurations"."client_secret_ciphertext" is null
                and "provider_application_configurations"."client_secret_nonce" is null
            ));
