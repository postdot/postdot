<!-- cspell:ignore Speaches LocalAI avifenc -->

# 0.1.0-alpha.11 release notes (draft)

## Assistant

- Choose **Add media** beside the assistant composer to attach files from the project's media
  library, or upload new ones into the library from the same window. Attachments are sent as
  references and appear as chips under your message. The assistant sees their names and
  descriptions, not the file bytes, and can include them when creating a new draft or attach
  them to an existing post's shared content. Scheduled channel versions stay unchanged until
  you apply the update on the post page. Switching projects keeps unsent attachments scoped to
  the project you picked them in.
- Enable optional dictation in **Settings**, **System**, **Dictation** with OpenAI or an
  OpenAI-compatible `/audio/transcriptions` server such as Speaches or LocalAI. When both the
  assistant and dictation are on, a **Dictate** button appears beside the composer. Recording
  stops automatically at the configured maximum (10 to 600 seconds, 120 by default), inserts
  the transcribed text at the cursor so you can edit before sending, and can be cancelled with
  **Cancel** or Escape. Postdot keeps no audio: recordings stay in memory for that one request
  and are never written to disk, transcripts or logs. Studio never uses the browser's built-in
  speech recognition.
- Assistant and Dictation settings now share the System page's Save and Discard changes bar,
  with **Test the connection** inside each card. Testing dictation sends one second of silent
  audio, so it needs no microphone.
- Security hardening for Assistant and Dictation settings: saved API keys carry over only when
  the provider and server origin stay the same, so switching providers or server addresses
  never sends an old key to a new destination. Model server addresses reject embedded
  credentials, query strings, fragments and cloud metadata hosts. Dictation checks
  authentication before revealing whether dictation is enabled, allows one active recording
  per person, bounds audio uploads (up to 12 MiB) and provider responses (1 MiB), and cancels
  the provider request if the browser disconnects.

## Studio

- Controls with visible text now include that text in their accessible name so speech-control
  users can activate them by saying what they see. Updated controls include the header search
  button, account menu trigger, composer channel selectors and Add channel button, publication
  "When and how" summary, editor toolbar buttons, queue tabs with counts, calendar cells, date
  picker days (with today marked via `aria-current`), archive headings, media description
  triggers, revealed Discord spoilers and manual copy buttons.

## API, MCP and CLI

- Standard API requests, including Better Auth and assistant chat routes, now enforce a 16 MiB
  (16,777,216 bytes) pre-parse body limit, including chunked requests, and return HTTP 413
  with `payload_too_large` when exceeded. Streaming media uploads, avatars, identity images,
  dictation recordings (up to 12 MiB) and MCP keep their own bounds.
- The CLI (`@postdot/cli`) and MCP cover the operations added through alpha.10 and alpha.11
  (excluding browser-only sessions, OAuth callbacks and realtime streams): inspecting and
  updating webhooks and rotating signing secrets; upgrading channel rules and managing custom
  profile drafts; project and workspace channel sharing, cadence and occupancy; project access
  (members, user and team grants, invitations) and categories; publication approvals, tags,
  first comments, adoption, rebasing and destination confirmation; installation health,
  readiness, version, recovery status, retirements and diagnostics; Bluesky, DEV Community and
  Mastodon analytics history; media download, usage, restore and permanent deletion; and
  connecting DEV Community, Discord, Telegram and custom HTTP publishers with credentials from
  a file or stdin.
- Manage dictation settings through the API (`GET` and `PUT /api/settings/assistant/transcription`,
  `POST /api/settings/assistant/transcription/test`), MCP (`get_transcription_settings`,
  `save_transcription_settings`, `test_transcription_settings`) and the CLI
  (`postdot settings assistant transcription get|set|test`).
- `postdot settings assistant` and `postdot settings assistant transcription` now use
  `--server-url` for an OpenAI-compatible model server address instead of `--base-url`, fixing
  a collision with the global `--base-url` flag that selects the Postdot server.
  `postdot publications publish` now accepts `--external-id`.

## Self-hosting

- Back up your database and media and preserve your deployment secrets before upgrading from
  alpha.10. Migration `0014_assistant_transcription` applies automatically on startup to store
  encrypted dictation settings.
- Optional `POSTDOT_ASSISTANT_TRANSCRIPTION_PROVIDER`, `POSTDOT_ASSISTANT_TRANSCRIPTION_BASE_URL`,
  `POSTDOT_ASSISTANT_TRANSCRIPTION_MODEL` and `POSTDOT_ASSISTANT_TRANSCRIPTION_API_KEY`
  variables can seed dictation settings in Compose or the environment; dictation stays off by
  default.
- Reverse proxy and API reference documentation record the 16 MiB standard API body limit
  alongside separate upload limits.

## Fixes

- Channel previews in the composer and the media information and deletion dialogs are sharp
  again: they load the stored preview or the original that fits their rendered size instead of
  the 256 px thumbnail. Calendar thumbnails now load the thumbnail instead of the original.
- Undoing a manual publication now reverses its published count, project time zone daily
  bucket, destination breakdown, lifecycle transition and completion latency within the same
  date range, and no longer shows a false incomplete-history warning in delivery analytics.
- PostgreSQL `SERIALIZABLE` transaction retries (`40001` and `40P01`) now use equal-jitter
  backoff, escalate after two conflicts to an exclusive in-process turn so shorter sibling
  transactions cannot starve them, and preserve conflict errors if nested savepoint cleanup
  fails. Worker stores also avoid unnecessary `SERIALIZABLE` transactions on empty sweeps and
  simplify multi-view joins to cut contention under concurrent load.

## Documentation and release process

- Added `bun run screenshots` (`scripts/product-screenshots.ts`) to regenerate the README
  image and `apps/docs/public/product/*` captures (compose, calendar, queue and detail crops,
  light and dark, WebP and AVIF) from a disposable seeded installation with a frozen clock.
- Updated the Assistant, CLI, MCP, API reference, reverse proxy and installation guides for
  media references, dictation, request body limits and CLI/MCP parity.
- Added `bun run test:e2e:parallel` to run the whole browser suite in four local shards in
  about ten minutes instead of about fifty.
- Added an agent-run readiness review checklist to `RELEASING.md` and updated the npm CI
  workflow so Changesets version-packages pull requests pass `main` branch protection without
  requiring a new changeset (PR #62).

## Dependencies

- Upgraded `@axe-core/playwright` to 4.14.1 for automated label-in-name accessibility checks.
