-- postdot:common
CREATE TABLE "installation_security_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"require_two_factor" bigint DEFAULT 0 NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "installation_security_settings_singleton" CHECK("id" = 'default'),
	CONSTRAINT "installation_security_settings_require_two_factor_valid" CHECK("require_two_factor" in (0, 1))
);
