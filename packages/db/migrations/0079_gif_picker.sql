-- GIF picker (Klipy), off by default.
--
-- The installation holds the self-hoster's own Klipy API key, encrypted like
-- every other stored secret, beside an enabled switch. Postdot ships no key.
--
-- A channel may opt in to downloading a provider GIF and re-uploading it,
-- because some platforms render a GIF only as an uploaded file. That path is
-- nominally against the provider's terms, so it is per channel and off unless
-- the key holder turns it on.
--
-- A publication records the GIF it carries and the delivery decision taken for
-- its channel: link, reupload, or omitted with a reason. The row holds provider
-- references only, never media bytes.

-- postdot:common
CREATE TABLE "installation_gif_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"encryption_version" bigint NOT NULL,
	"encryption_key_id" text NOT NULL,
	"nonce" blob NOT NULL,
	"ciphertext" blob NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "installation_gif_settings_singleton" CHECK("id" = 'default')
);

CREATE TABLE "channel_gif_settings" (
	"channel_id" text PRIMARY KEY NOT NULL,
	"reupload" bigint DEFAULT 0 NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "channel_gif_settings_reupload_valid" CHECK("reupload" in (0, 1))
);

CREATE TABLE "publication_gifs" (
	"publication_id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"gif_id" text NOT NULL,
	"url" text NOT NULL,
	"title" text NOT NULL,
	"preview_url" text NOT NULL,
	"width" bigint,
	"height" bigint,
	"delivery" text NOT NULL,
	"omitted_reason" text,
	"created_at" bigint NOT NULL,
	FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "publication_gifs_provider_valid" CHECK("provider" in ('klipy')),
	CONSTRAINT "publication_gifs_delivery_valid" CHECK("delivery" in ('link', 'reupload', 'omitted')),
	CONSTRAINT "publication_gifs_omitted_reason_valid" CHECK(("delivery" = 'omitted' and "omitted_reason" is not null)
		or ("delivery" <> 'omitted' and "omitted_reason" is null)),
	CONSTRAINT "publication_gifs_size_valid" CHECK(("width" is null or "width" > 0) and ("height" is null or "height" > 0))
);
