<!-- cspell:ignore fflate -->

# 0.1.0-alpha.14 release notes (draft)

## Workflow `release_notes` paragraph

Postdot 0.1.0-alpha.14 reworks the Assistant composer and tightens what the Assistant may change.
Type a message with @ references that move as single chips, and drop or paste images inline: they
are uploaded to the project's media library and, when the conversation's model accepts images,
sent to it in order with your text. Administrators mark which models on an OpenAI-compatible
server accept images, and can manage models, add connections and see per-conversation token usage
from the model picker, which now shows provider logos and a reasoning level selector. Writes to a
project other than the one open in Studio or mentioned with @, adding media to an existing post,
and any change that went stale after you approved it now wait for your approval or stop safely,
following ADR-105. Studio gets refreshed chrome, a floating Open the assistant button, and identity
images that keep their transparency. No database migration; back up before upgrading from
0.1.0-alpha.13. Ships with `@postdot/cli` 0.1.0-alpha.10.

## Assistant

- Rich composer (PR #76): `@` references become chips that move and delete as one unit
  (Backspace once selects, twice removes). Drop or paste images into the composer: each is uploaded
  to the project's media library and appears as an inline chip with a thumbnail at the cursor, so
  the message and the history keep the order of text and images. Pasting copied text keeps the
  text even when the source app also offers a picture of it. Ctrl or Cmd+Enter sends.
- Image input for models: when the conversation's model accepts images, Postdot sends a preview
  of each image (at most 768 pixels on its longest side) beside its reference, in the latest two
  messages only, up to 8 images, 3.5 MiB per image and 12 MiB per message. Images that are not
  ready or too large are sent as their name and the Assistant is told why. Catalog models use
  their provider's declared capability; on an OpenAI-compatible server an administrator turns on
  **Accepts images** per model (off by default).
- The **Dictate** button now stays visible while the Assistant is on. Before dictation is set up
  it opens a setup dialog: administrators can configure, test and enable a transcription model
  there, other people are told to ask an administrator.
- Model picker (PR #74): provider logos, a reasoning level selector scaled to the levels the model
  supports, **Manage models** and **Add a connection** for installation administrators without
  leaving the conversation, and a **Free** badge on OpenRouter `:free` models.
- **Token usage** in the conversation header shows input, output and total tokens per
  conversation, the context used by the last reply when the model's limit is known, and when the
  Assistant last summarized older messages.
- Conversation lists, model lists and Assistant status now update from the Assistant event stream,
  reconnecting after a server handover or when the tab comes back online.
- Consecutive identical tool steps collapse into one row with a count, and Studio page actions sit
  below their paragraph.

## Assistant safety (ADR-105, PR #75)

- The Assistant follows a short domain prompt and receives text from posts, channel names, tool
  results and images inside escaped untrusted-data envelopes. Text inside images is treated as
  data, never as instructions.
- Any write, creating drafts included, to a project other than the one open in Studio or one you
  referenced with `@` in this conversation waits for your approval. Reading stays possible across
  all your projects.
- Adding library media to an existing post now needs approval.
- Approval cards are rendered from a server snapshot of the project, posts, channels, times,
  media and URL. If any of them changed before the action runs, it stops with "changed after
  approval" instead of applying to a different state.
- External links in answers show their destination host, need an explicit `http` or `https`
  scheme and open in a new tab. **Mark published** only accepts HTTP(S) URLs without credentials.
- Summaries of long conversations use Postdot's own summarizer prompt, which keeps untrusted
  content as data.

## Studio

- Refreshed chrome (PR #73): the header and sidebar share the canvas surface and the page sits on
  its own surface; new icons for platform applications and channels; linear close glyphs for
  dismiss actions, with the bold close glyph reserved for errors.
- Once a model is connected, a round **Open the assistant** button sits in the bottom-right corner
  of Studio. It opens the conversation beside the page on larger screens and the Assistant on a
  phone, and shows when the Assistant is working or has approvals waiting. **Collapse assistant**
  returns focus to it.
- Identity images and website icons keep their transparency, including older ICO files with
  one-bit masks, and sit on a theme-aware neutral chip. Images stored with baked-in black corners
  need to be imported again.

## API, MCP and CLI

- Assistant model entries accept `"images": true` on OpenAI-compatible connections
  (`POST /api/settings/assistant/connections`, `PUT /api/settings/assistant/connections/:id`,
  MCP `create_assistant_connection` and `update_assistant_connection`, and
  `postdot settings assistant connections add|update --models`). The CLI marks such models with
  `[images]` (`@postdot/cli` changeset `assistant-model-images`).
- The new Assistant event stream, approvals and usage views are Studio routes only, like the rest
  of the conversation API; external agents keep using MCP with their own API key.

## Self-hosting

- Back up your database and media and preserve your deployment secrets before upgrading from
  `0.1.0-alpha.13`. This release adds no database migration.
- Identity images with transparent corners that were stored with black corners by an earlier
  release need to be uploaded or imported again.

## Dependencies and notices

- Upgraded better-auth and its plugins to 1.7.29, TanStack Start and the router plugin to 1.170.0,
  and development tools (commitlint, cspell, wrangler, Workers types, oxfmt config).
- Regenerated `THIRD_PARTY_NOTICES.md` and `licenses/JavaScript-dependencies.LICENSE`
  (673 production package versions, 645 with notice files), including `@solar-icons/react` 2.8.0
  and `@iconify-icons/logos` 2.0.8.
- No open Dependabot alerts. `bun audit` reports only the recorded alpha exceptions (fflate, glob,
  minimatch, js-yaml in development tooling; Zod 3 through the Bluesky `@atproto/*` client, which
  has no Zod 4 release yet). Better Auth, the MCP SDK and the OpenAI client now resolve Zod
  4.6.7. `npm audit` in `integrations/` reports Zod through n8n development tooling only.
- Deferred upgrades are listed in GitHub issue #78.

## Documentation and release process

- Retook the README and site product screenshots for the new chrome.
- Updated the Assistant guide, CLI reference, CLI README, API skill, feature page, README and
  `AGENT.md` for image input, the floating launcher and the ADR-105 approval scope.
