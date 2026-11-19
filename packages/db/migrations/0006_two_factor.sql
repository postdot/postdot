-- postdot:common
ALTER TABLE "user" ADD COLUMN "two_factor_enabled" bigint DEFAULT 0 NOT NULL;

CREATE TABLE "two_factor" (
	"id" text PRIMARY KEY NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"user_id" text NOT NULL,
	"verified" bigint DEFAULT 1 NOT NULL,
	"failed_verification_count" bigint DEFAULT 0 NOT NULL,
	"locked_until" bigint,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "two_factor_secret_idx" ON "two_factor" ("secret");

CREATE INDEX "two_factor_user_id_idx" ON "two_factor" ("user_id");
