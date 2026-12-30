# SPEC-019 The assistant workspace

Status: accepted, 2026-11-27; steps 1 to 4 implemented (AI-718, AI-719, AI-720 shipped in 0.1.0-alpha.10; AI-725 completed on milestone/alpha-11). Owner took recommendations 3a to 3c of the
[editing and assistant proposal](https://claude.ai/artifact/THqQftHjBXsQ3eqkhjcZtF). Owner:
Product. Source: ISSUE-211. Builds on [SPEC-018](SPEC-018-assistant-in-studio.md) and
[ADR-104](../decisions/ADR-104-assistant-in-studio.md); amends ADR-104 decision 5.

## Problem

The first panel (AI-709, AI-710) treats the assistant as a drawer beside a page. For some people
the assistant will be the main way to use Postdot. It needs a place of its own, as in Cursor 2,
Claude and ChatGPT on desktop or Twenty's AI view, without ever covering the classic Studio.

## Principles

1. **Two modes of equal rank.** "Studio" and "Assistant" sit at the top of the sidebar. Neither is
   secondary; switching keeps each mode's state (page, scroll, open conversation, draft message).
2. **Side by side, never over.** The assistant never overlays a page. Studio pages open beside
   a conversation in a split view; a conversation stays beside Studio pages as a pane.
3. **Real pages, not copies.** "Open beside" shows the actual Studio page, fully usable, so a
   person can edit a post while the assistant waits for an approval.
4. **Studio draws, the model asks.** Rich answers are typed blocks that Studio renders with its
   own components. No code or markup from a model is executed or injected.
5. **Same access, same checks.** Everything from SPEC-018 holds: the person's own access, the
   assistant's own tools, approval before any change to delivery, deletion or sharing.

## Layout

- **Assistant mode.** The sidebar lists conversations (New conversation, search, groups Today,
  This week, Older; a pending approval shows on its row). The conversation takes the centre with
  a reading width of about 46rem.
- **Split view.** "Open beside" on a block or a link opens the page in a second pane. A separator
  resizes it (keyboard: arrow keys, Home and End; minimum width per pane); a control swaps the
  page pane to the left or right. Width and side are kept per person in the browser. Closing the
  page pane returns to the conversation alone.
- **Studio mode.** The current conversation can stay as a right pane beside any page, or collapse
  to a floating button showing activity and the number of approvals waiting. The button opens
  the pane and is keyboard reachable and named for screen readers.
- **Phone (under 768 px).** Assistant mode takes the full screen; "Open" goes to the page with a
  back link to the conversation. The floating button opens the full-screen Assistant on phones.
  A pending approval also shows as a badge on the Assistant mode switch.
- The window still scrolls the page (DESIGN.md, Page scrolling); each pane of the split view is a
  bounded frame with its own scroll, which is the stated exception.

## Composer

Multi-line text (Enter sends, Shift+Enter adds a line), Send turns into Stop during an answer,
the model picker of the conversation, and mentions with `@` for a project, post, publication or
channel (inserted as a reference the tools resolve, not as pasted text). Attachments, in order:

1. Postdot objects through `@` (step 2).
2. Media from the project library and files uploaded into it, passed as references (step 4).
   Sending images to a model waits for the image brick and a model that accepts them.
3. Dictation (step 4) through a transcription model the administrator enables; hidden when none
   is set. The browser's own speech recognition is not used: it sends audio to a third party.

## Conversations (decision 3a)

- Several conversations per person, replacing ADR-104 decision 5. Each has a title (named from
  the first exchange by the conversation's model, editable), a model, created and updated
  times, and an optional pin.
- Stored in the person's existing durable store (SPEC-018), with a small index table for listing
  and a derived full-text index of committed message text. Title matches come first.
  A message result shows an excerpt and opens the transcript at that message.
- Delete one conversation, or all of them from account settings. The administrator's retention
  (90 days by default) applies per conversation, counted from its last message.
- A conversation opened in two tabs shows the same messages; only one answer runs at a time per
  conversation, and a second send waits or is refused in plain words.

## Models (decision 3b)

- The administrator enables a list of models for the installation (per provider connection) and
  marks one as the default. Studio, API, MCP and CLI expose the same setting; environment
  variables only seed it.
- A person picks a model per conversation from that list; a new conversation uses the
  person's last choice, else the default. If a model is later disabled, its conversations show
  that in one sentence and continue with the default after the person confirms.
- The picker shows each model's name and a short note the administrator may add ("fast",
  "best for long posts"); no prices or token counts in Studio.

## Rich blocks (decision 3c)

The assistant gets display tools; each returns data checked against a schema and Studio renders
it with existing components. First set:

| Block             | Shows                                                         | Opens beside        |
| ----------------- | ------------------------------------------------------------- | ------------------- |
| Post preview      | a channel version as that channel will show it                | the post page       |
| Publication list  | publications with channel, state and local time               | the Queue, filtered |
| Calendar extract  | a week or month with scheduled publications                   | the calendar        |
| Performance chart | one metric over time from saved engagement history            | Performance         |
| Approval card     | before and after for a change awaiting approval (exists)      | the affected page   |
| Choices           | two to five options as buttons; the choice is sent as a reply | none                |

Answers render Markdown (paragraphs, lists, emphasis, links to Studio pages) through a safe
renderer with no raw HTML. Free HTML in an isolated frame, MDX and generated-interface formats
are studied after this set.

## Steps

1. **Workspace shell**: the two modes, Assistant mode with the current single conversation,
   split view with Open beside, the Studio pane and rail, phone layout, Markdown answers.
2. **Conversations and models**: several conversations, sidebar history and title search, the
   model list in settings (Studio, API, MCP, CLI, docs), the picker, `@` mentions.
3. **Rich blocks**: the display tools and blocks above, evaluated with free models as in
   SPEC-018.
4. **Attachments and dictation**: library media and uploads as references, transcription model
   setting.

Each step ships complete: four languages, light and dark, 1440 and 390 px, keyboard and screen
reader paths, unit and e2e tests, docs. The Assistant mode is always reachable. When no model
is configured, it shows setup guidance in place of the composer.

## Not in scope

Documentation tools and installation context (later, without sensitive data), image generation,
event-started runs (SPEC-018 step 3), sharing conversations between people.

## Amendment: Multiple provider connections and reasoning levels (2026-11-29, ISSUE-236)

### Motivation

People often hold several AI providers at once (OpenRouter, Anthropic, OpenAI, Google Gemini,
and local OpenAI-compatible servers) and expect to switch provider, model and reasoning level
from the conversation composer without changing installation settings.

### Data model

1. **`assistant_provider_connections`** stores one row per configured provider connection:
   `id` (text primary key), `provider` (`openai-compatible`, `openai`, `anthropic`, `google`,
   `openrouter`, and since migration 0112 `opencode`,
   `opencode-go`, `mistral` and `meta`, and since migration 0113 `deepseek`, `groq`, `minimax`,
   `moonshotai`, `vercel-ai-gateway`, `xai` and `zai`), `label` (optional display name, up to 80
   characters), `base_url` (for `openai-compatible`, and for the platform in China of `minimax`,
   `moonshotai` and `zai`), `enabled`
   (0 or 1), `models_json` (JSON array of up to 50 `{ id, note? }` entries with unique nonempty
   IDs per connection), `context_window` (nullable
   integer), per-connection encrypted API key (`encryption_version`, `encryption_key_id`,
   `api_key_nonce`, `api_key_ciphertext`), `created_at` and `updated_at`.
   Each API key is encrypted with `SecretCipher` using AAD bound to the connection ID
   (`{ recordId: id, purpose: ['assistant-provider-connection'] }`).
2. **`installation_assistant_config`** stores singleton installation-level settings (`id = 'default'`):
   `enabled` (0 or 1), `default_connection_id`, `default_model`, `max_running`, `max_turns`,
   `answer_timeout_seconds`, `retention_days` and `updated_at`. It holds no secrets.
3. **`assistant_conversations`** and **`assistant_model_preferences`** gain two nullable/defaulted
   columns: `connection_id` (text, default `''`) and `reasoning_level` (nullable text, one of
   `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`). A composite `(connection_id, model)`
   identifies a model unambiguously even when two connections enable the same model ID.

### OpenCode Models and OpenCode Go

Read on 26 December 2026 in OpenCode's documentation (console/models, console/go,
console/harnesses, console/api). "Zen" is the former name of OpenCode Models.

- **What other clients may do:** call every paid model and every model of Go, with an API key,
  their own user agent and one stable `x-opencode-session` per conversation. The free models of
  the pay-as-you-go list answer 403 outside OpenCode. Postdot says `postdot/<version>`, never
  presents itself as OpenCode, leaves those models out and refuses one typed by hand when the
  connection is tested or saved (`assistant_refused_model`).
- **The list** comes from the two public addresses, without the key, once an hour at most. If
  the service is silent, the last list serves, or the models `pi-ai` knows. Only chat models that
  accept tools are kept. Addresses written in the list are ignored: the key goes only where
  `pi-ai` says.
- **The session** is a hash of the conversation identifier, the same for its title and summaries.
- **Two models of Go cost data instead of money.** They are marked free, with "May train on what you
  send" in the form and in the model picker, and "Not offered in every country" when it is so.
- **No sign-in with an OpenCode account.** Its authorization server is documented for the Console
  MCP server; for models, other applications are only told to use an API key.
- **Open point:** the Go page describes the plan as made for "OpenCode and other coding agents that
  produce similar types of requests". The Assistant is an agent with tools, not a coding agent.

### Mistral and Meta

Read on 26 December 2026. Principle for every provider: offer only what its rules allow, and tell the
person before they put their account at risk.

- **Mistral** (docs.mistral.ai, billing and subscriptions): Pro, Max and Team include two monthly
  allowances, one for Vibe and one for the API. Third-party tools count on the API one, so an API key
  is the way. The Vibe sign-in is not reused.
- **Meta** (Model API terms, 3.2): the key of a Muse Code subscription "is for use only with the coding
  harness". Postdot offers the pay-as-you-go key only, says so under the key field, and never calls
  the subscription sign-in that `pi-ai` also ships.

### DeepSeek, Groq, Kimi, MiniMax, Vercel AI Gateway, xAI and Z.ai

Terms opened on 27 December 2026. All seven allow a self-hosted server that calls the API with the
person's own key, and all are offered with a pay-as-you-go API key only.

| Service                                         | What its terms say                                                                                                                      | To know                                                                                                   |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| DeepSeek (open platform terms, 1.1)             | "integrate the capabilities of the DeepSeek models into various downstream systems, applications" for "internal and external end users" | Nothing found on training with API inputs                                                                 |
| Groq (services agreement, 3.1)                  | "integrate the Cloud Services [...] into your Customer Application"                                                                     | No training on inputs (4.2)                                                                               |
| Kimi (platform.kimi.ai, model use agreement, 1) | "integrate the Services into your own applications" and offer them to end users                                                         | Content may be used to improve the service (4). Kimi Code is another product                              |
| MiniMax (terms of service)                      | "exclusively for your own products or projects"; applications and their end users are foreseen                                          | Identity check of the account. M Plan is "for individual, interactive developer use"                      |
| Vercel AI Gateway (AI product terms, 2 and 8.3) | Internal business use, and applications under the customer's responsibility                                                             | The terms of each model's maker apply as well                                                             |
| xAI (enterprise terms, 1.1)                     | "develop integrations between the Services and Customer's own products"                                                                 | No training on content, subject to the account's settings. The SuperGrok sign-in of `pi-ai` is never used |
| Z.ai (additional terms for API services)        | "use Z.ai's API to integrate the Services into your applications"                                                                       | No training on API content. The GLM Coding Plan is closed to other apps                                   |

- **The `zai` provider of `pi-ai` calls the address of the GLM Coding Plan**
  (`/api/coding/paas/v4`). Postdot replaces it with the address of the API (`/api/paas/v4`), for
  every model, known or not. A test holds it.
- **Two platforms:** MiniMax, Kimi and GLM have one for China and one for the rest of the world, and a
  key works only on the one that issued it. The connection keeps the address in China, or none; the
  server refuses any other address, and a stored key never follows to the other platform. The Chinese
  terms allow the same use.
- **Lists:** batch jobs, moderation, voice and drawing models are left out, with the unreleased
  models of Vercel (their makers may train on what is sent) and Kimi K2, retired this month.

### Migration and rollback safety

- Portable migration **`0015_assistant_connections.sql`** (`-- postdot:common`) is strictly
  expand-only: it creates `assistant_provider_connections` and `installation_assistant_config`,
  adds `connection_id` and `reasoning_level` to `assistant_conversations` and
  `assistant_model_preferences`, and indexes `assistant_conversations (connection_id)`.
  The previous `installation_assistant_settings` table is neither modified nor dropped by the
  migration. Subsequent edits to the `'default'` connection keep the legacy row in sync
  (provider, server, model, limits and key), and deleting `'default'` or clearing its key removes
  the legacy row or clears its key so rotated or revoked keys are never retained in backups,
  transfers or rollbacks. A rollback to `0.1.0-alpha.11` restores the configuration mirrored in
  the legacy row.
- On startup, when `installation_assistant_config` has no row and `installation_assistant_settings`
  has a saved record, Postdot decrypts the legacy record inside one transaction, inserts a
  connection with ID `'default'` (when a provider/model or credential was configured), writes
  `installation_assistant_config` with `default_connection_id = 'default'`, and backfills
  existing `assistant_conversations` and `assistant_model_preferences` rows where
  `connection_id = ''` to `'default'`. The step is idempotent across concurrent replicas.
- Environment variables (`POSTDOT_ASSISTANT_*`) continue to seed an in-memory `'deployment'`
  connection only while `installation_assistant_config` has no row. The first runtime write
  persists settings to the database and ends environment seeding.

### Security rules

- API keys are encrypted at rest per connection and are never returned by any API, MCP or CLI
  response; admin responses return `hasApiKey: boolean`, and `GET /api/assistant` omits key
  and server address fields altogether.
- Per-connection key and origin binding (AI-725 rule): when updating or testing an existing
  connection with `apiKey` omitted, its stored key carries over only while `provider` and
  (for `openai-compatible`) the `baseUrl` origin stay identical. Changing provider or origin
  drops the stored key. Testing a new connection without a `connectionId` never reuses any
  stored key.
- Server addresses for `openai-compatible` must be absolute `http` or `https` URLs without
  embedded credentials, query strings, fragments or infrastructure metadata hosts.

### API, MCP and CLI surface

- **Admin endpoints** (`instance:admin`):
    - `GET /api/settings/assistant` (`getAssistantSettings`): returns `enabled`,
      `defaultConnectionId`, `defaultModel`, `limits`, `connections` (each with `hasApiKey` and
      `conversationCount`), `source`, plus backward-compatible top-level fields (`provider`,
      `baseUrl`, `model`, `models`, `contextWindow`, `hasApiKey`) derived from the default
      connection.
    - `PUT /api/settings/assistant` (`saveAssistantSettings`): updates `enabled`,
      `defaultConnectionId`, `defaultModel` and `limits`. For one release, passing the legacy
      single-provider fields (`provider`, `baseUrl`, `model`, `models`, `contextWindow`, `apiKey`)
      acts as a thin alias that updates or creates the default connection while preserving other
      connections.
    - `POST /api/settings/assistant/test` (`testAssistantSettings`): kept as a thin alias testing
      the default connection with the same key/origin binding.
    - `GET /api/settings/assistant/connections` (`listAssistantConnections`): lists connections
      and the installation default.
    - `POST /api/settings/assistant/connections` (`createAssistantConnection`): creates a
      connection and optionally sets its model as the default.
    - `PUT /api/settings/assistant/connections/:id` (`updateAssistantConnection`): updates a
      connection with per-connection key/origin binding.
    - `DELETE /api/settings/assistant/connections/:id` (`deleteAssistantConnection`): deletes a
      connection, reports `affectedConversations`, and reassigns the default if needed.
    - `POST /api/settings/assistant/connections/test` (`testAssistantConnection`): tests an
      unsaved or existing connection (`connectionId` optional) without saving.
    - `GET /api/settings/assistant/models` (`listAssistantModels`): adds `reasoningLevels` to
      each catalog model entry when supported.
- **Session endpoints** (Studio):
    - `GET /api/assistant`: returns `enabled`, `hasConversation`, `defaultConnectionId`, `model`,
      `connections` (enabled connections with enabled models, optional friendly `name`, `note`
      and `reasoningLevels` when supported by provider and model), backward-compatible `models`,
      and optional `transcription`.
    - `POST /api/assistant/conversations`: starts a new conversation with the installation default
      (`defaultConnectionId`, `defaultModel`, `reasoningLevel: null`), or an explicit enabled
      selection when supplied in the body. This supersedes the earlier "person's last choice"
      rule so new conversations start predictably on the administrator's default.
    - `PATCH /api/assistant/conversations/:id`: accepts `connectionId`, `model` and
      `reasoningLevel` (`null` for model default, or a level supported by that model), in addition
      to `title` and `pinned`.
- **MCP**: exposes `list_assistant_connections`, `create_assistant_connection`,
  `update_assistant_connection`, `delete_assistant_connection` and `test_assistant_connection`
  alongside the existing settings tools.
- **CLI** (`@postdot/cli`): adds `postdot settings assistant connections list | add | update | test | remove`
  and `--default-connection` / `--default-model` on `postdot settings assistant set`.

### Settings and composer picker behaviour

- **Assistant settings (`/dashboard/settings/assistant`)**: administrators toggle the
  assistant, choose the installation default model across all enabled connections, manage the
  list of provider connections (add, edit, test before saving, enable/disable, remove), and
  adjust limits. Page-level changes use the shared Save and Discard bar; connection forms open
  in a dialog with one Save and inline Test the connection. Disabling or removing a connection
  used by existing conversations shows a confirmation dialog naming the affected conversation
  count and explaining that those conversations keep their history and ask to pick another
  model.
- **Composer picker**: a compact button displays the active model (and active reasoning level
  when set). Opening the popover shows enabled connections as a side rail on desktop (or filter
  chips on narrow viewports) alongside a searchable, keyboard-navigable model list (`ArrowUp`,
  `ArrowDown`, `Enter`, `Escape`). When the active model supports reasoning levels (derived
  from the provider catalog), a compact reasoning selector appears inside the popover footer
  and updates the conversation immediately. Only administrator-enabled models appear. If a
  conversation's connection or model was removed or disabled, Studio shows `assistant_model_disabled`,
  offers one-click fallback to the installation default when available, and keeps the picker
  open to choose any other available model.

## Amendment: editing drafts, and tools that wait (2026-12-26, ASSIST-EVAL)

- **`edit_draft`** changes the text of a draft or a scheduled post, on every channel or on the
  named ones. It always asks: the card shows the complete new text and the channels it changes,
  and the call fails closed if any of them changed meanwhile. A scheduled publication keeps its
  time and gets the new text. Automations may not use it, since nobody sees the card.
- **`create_draft` takes `versions`**, the channels whose text differs from the shared one.
- **Tools wait by subject.** A model reads every offered tool before each answer; some providers
  refuse more than 64. A private conversation offers the everyday tools and `open_tools`, which adds
  one subject (tags, signatures, campaigns, client review...) to the conversation for good. The
  list is in `tool-loading.ts`. A new tool that is not needed every day belongs there. Waiting only
  hides a tool from the model: it stays registered, so a card already waiting still runs. Shared
  conversations keep the whole list, because their turns keep no state between requests.
- **Ids are forgiving, writes are not.** Where a tool needs a post it accepts the id of one of its
  publications or its exact title. An action on the whole post (cancel, delete) refuses both when
  the post is on several channels, and says how to reach one channel or all.

## Permissions (owner's decision of 30 December 2026)

A person may let the Assistant act without asking, almost entirely or entirely, and take it back at any
time. Nobody is pushed into it. It saves a question and gives no right: role, reviews by another person,
channels, cadence and budgets are checked as before.

- A permission belongs to a person, a project and one line: write and tidy, plan and move, publish now,
  reply to comments, delete on its own initiative, spend on generated pictures and videos. Each line asks or
  acts alone. Changing one keeps the others.
- Three levels set every line at once: each time, the essential (writes freely, asks for the rest), acts
  alone. Everybody starts at the essential. Deleting and spending ask at every level: only their own line
  changes that. Access, keys, clients, the request of somebody else and links for people outside have no line.
- A card offers "Approve and stop asking" for the first four lines, with the line and the project under it. It
  is saved once the action succeeded, never over a newer choice. A line in the conversation says what is now
  allowed, with Undo, or that an action went without a card, with the way to the page.
- `action-decision.ts` decides for Studio, the phone and the panel of the extension; they only draw. The
  choice is read before each action, so what was taken back asks again in a conversation already open.
- It covers what the person asks for. Once the conversation read something from outside, the words of the
  person must ask for that kind of action too, and for this answer only a post made here or pointed at goes on.
- It never applies to another project than those of the conversation, past the limit of a channel, to a
  scheduled run, an automation, a shared conversation, a key, the CLI or MCP.
- Only somebody signed in reads or changes it, for themselves (`permission-routes.ts`). The table
  `assistant_permissions` names its holder, so that another one than the person's Assistant can come later.
- `list_inbox_comments` and `reply_to_comment` exist in private conversations only. Automations may not use the
  second: their "reply to comments" still means the thread of the team.
