-- Queue slots: a channel's usual posting times (0.8 candidate 1).
--
-- One row per weekly slot: a weekday (0 = Sunday, 6 = Saturday, the
-- JavaScript convention) and a minute of the day (0 to 1439) in the
-- channel's cadence time zone. Slots propose times; cadence limits still
-- refuse. A channel without slot rows offers no next-free-slot choice.
--
-- Slots are written through the channel cadence update, so the cadence
-- revision covers them and no separate revision column is needed.
--
-- Expand-only: older releases ignore the new table.

-- postdot:common
CREATE TABLE "channel_slots" (
	"channel_id" text NOT NULL,
	"weekday" bigint NOT NULL,
	"minute_of_day" bigint NOT NULL,
	FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "channel_slots_weekday_valid" CHECK("weekday" >= 0 AND "weekday" <= 6),
	CONSTRAINT "channel_slots_minute_valid" CHECK("minute_of_day" >= 0 AND "minute_of_day" <= 1439),
	CONSTRAINT "channel_slots_pk" PRIMARY KEY ("channel_id","weekday","minute_of_day")
);
