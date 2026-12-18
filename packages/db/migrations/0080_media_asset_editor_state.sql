-- Editor state saved beside a media asset (the meme editor's layer document),
-- so a captioned image can be reopened and edited later instead of starting
-- from the flattened export. Opaque JSON text owned by the Studio editor;
-- null for every asset that was never edited there.

-- postdot:common
ALTER TABLE "media_assets" ADD COLUMN "editor_state" text;
