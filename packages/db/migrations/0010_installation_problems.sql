-- postdot:common
CREATE TABLE "installation_problems" (
	"id" text PRIMARY KEY NOT NULL,
	"occurred_at" bigint NOT NULL,
	"source" text NOT NULL,
	"code" text NOT NULL,
	"message" text NOT NULL,
	"project_id" text,
	"subject_type" text,
	"subject_id" text,
	CONSTRAINT "installation_problems_source_valid" CHECK("source" in ('publication', 'webhook', 'email', 'worker', 'media', 'sign_in', 'storage', 'request')),
	CONSTRAINT "installation_problems_code_nonblank" CHECK(length(trim("code")) > 0),
	CONSTRAINT "installation_problems_message_nonblank" CHECK(length(trim("message")) > 0),
	CONSTRAINT "installation_problems_subject_pair_valid" CHECK(("subject_type" is null and "subject_id" is null) or ("subject_type" is not null and length(trim("subject_type")) > 0 and "subject_id" is not null and length(trim("subject_id")) > 0))
);

CREATE INDEX "installation_problems_occurred_idx" ON "installation_problems" ("occurred_at", "id");
