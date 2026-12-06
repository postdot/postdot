-- Labs feature switches: runtime toggles for experimental features.
-- Scope is 'installation' today (scope_id = 'default'); the composite primary key allows a
-- future release to narrow a switch to specific projects without rewriting this table.
-- Expand-only: older releases ignore the new table.

-- postdot:common
CREATE TABLE "installation_labs_settings" (
	"feature_id" text NOT NULL,
	"scope_type" text NOT NULL,
	"scope_id" text NOT NULL,
	"enabled" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	PRIMARY KEY ("feature_id", "scope_type", "scope_id"),
	CONSTRAINT "installation_labs_settings_scope_type_valid" CHECK("scope_type" in ('installation')),
	CONSTRAINT "installation_labs_settings_enabled_valid" CHECK("enabled" in (0, 1))
);
