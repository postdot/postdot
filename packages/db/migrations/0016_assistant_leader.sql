-- postdot:common
CREATE TABLE "assistant_leader" (
    "id" text PRIMARY KEY NOT NULL CHECK ("id" = 'default'),
    "address" text NOT NULL,
    "backend_pid" integer NOT NULL,
    "backend_started_at" text NOT NULL
);
