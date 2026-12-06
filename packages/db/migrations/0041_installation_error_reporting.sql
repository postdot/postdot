-- postdot:common
CREATE TABLE "installation_error_reporting" (
    "id" text PRIMARY KEY NOT NULL CHECK ("id" = 'default'),
    "enabled" bigint NOT NULL CHECK ("enabled" in (0, 1)),
    "dsn" text,
    CHECK ("enabled" = 0 OR "dsn" IS NOT NULL)
);
