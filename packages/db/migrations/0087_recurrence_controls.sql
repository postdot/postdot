-- Recurrence controls: pause, an end date, a weekly cadence and rotating
-- text variants on evergreen publications. The cadence kind defaults to the
-- existing interval behaviour; the variant list is a JSON array of texts
-- (empty means every occurrence repeats the same text), and the last used
-- variant index drives ordered rotation and shuffle without repetition.

-- postdot:common
ALTER TABLE "publications" ADD COLUMN "recurrence_cadence_kind" text NOT NULL DEFAULT 'interval';
ALTER TABLE "publications" ADD COLUMN "recurrence_weekday" integer;
ALTER TABLE "publications" ADD COLUMN "recurrence_time" text;
ALTER TABLE "publications" ADD COLUMN "recurrence_ends_at" bigint;
ALTER TABLE "publications" ADD COLUMN "recurrence_paused_at" bigint;
ALTER TABLE "publications" ADD COLUMN "recurrence_variants_json" text NOT NULL DEFAULT '[]';
ALTER TABLE "publications" ADD COLUMN "recurrence_rotation" text NOT NULL DEFAULT 'ordered';
ALTER TABLE "publications" ADD COLUMN "recurrence_last_variant_index" integer;
