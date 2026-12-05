-- postdot:common
CREATE TABLE "installation_secret_key" (
    "id" text PRIMARY KEY NOT NULL CHECK ("id" = 'default'),
    "key_id" text NOT NULL,
    "key_digest" text NOT NULL
);
