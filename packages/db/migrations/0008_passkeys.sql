-- postdot:common
CREATE TABLE "passkey" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"public_key" text NOT NULL,
	"user_id" text NOT NULL,
	"credential_id" text NOT NULL,
	"counter" bigint NOT NULL,
	"device_type" text NOT NULL,
	"backed_up" bigint NOT NULL,
	"transports" text,
	"created_at" bigint,
	"aaguid" text,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "passkey_user_id_idx" ON "passkey" ("user_id");

CREATE UNIQUE INDEX "passkey_credential_id_unique" ON "passkey" ("credential_id");
