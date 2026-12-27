# @postdot/cli

## 0.14.0

### Minor Changes

- Choose how far a key may go with `api-keys create --autonomy <drafts|asks|full>` and `--administration`. A key created without a level or actions now prepares and asks. Add `projects policy set --late-limit <minutes|always>` for planned posts that are late, `--server-url` for assistant providers with a platform in China, and the rights of the key itself in `doctor`.

### Patch Changes

- e4d9913: Limit `postdot settings browser-access --json` output to `{ browserAccess }` instead of printing the full Labs settings payload.

## 0.13.0

### Minor Changes

- Add `designs` (compose, change, see, export, `.postdot` files), `backups` (list, create, schedule, delete, history), `channels past-posts`, `channels connect-link`, `projects links-page`, `analytics export-csv`, `publications restore` and the models of a shared conversation. `channels create --preset` accepts every platform the server knows and `--profile-file` creates a custom channel. Every command accepts `--confirm`.

## 0.12.0

### Minor Changes

- Add `projects rename` and `workspaces rename`, and `--cursor` to read older entries of the project activity.

## 0.11.0

### Minor Changes

- Add `--provider <klipy|giphy>` support to `postdot settings gif key` and display the active GIF provider in `postdot settings gif get`.

## 0.10.0

### Minor Changes

- 700d300: Add `--monthly-image-cap` to `settings assistant budgets set`, add `settings assistant transcription models` plus `groq` and `mistral` dictation providers, and add `--force` to `exports download` alongside streamed archive import parity.

## 0.9.0

### Minor Changes

- a0312b2: Add the Postdot 0.9.0 command surface since 0.8.0: campaigns and UTM link
  tracking (`projects campaigns`), RSS and Atom feeds (`feeds list|add|items|
  pause|resume|remove|switch` and the installation switch), project archive
  exports and imports (`exports list|start|get|download|import`), CSV import
  receipts (`posts import-csv --import-id` retries safely after a lost response
  and reports replayed rows), assistant usage and budgets (`settings assistant
  usage` and `settings assistant budgets set` with monthly and per-run token
  caps plus the automations kill switch), and agentic automations with manual,
  scheduled and event triggers (`automations list|create|get|update|delete|
  run|runs`, with `--event-kind comment_received|publication_failed|feed_item`
  for event triggers).

## 0.8.0

### Minor Changes

- Add `channels best-time` and `channels find-slots`, `publications bulk-edit`,
  `publications review-links list|create|revoke`, and `publications schedule` options `--planned`,
  `--confirm-planned` and `--recurrence-scope occurrence|following`. Add
  `projects channel-sets list|add|edit|remove`, `projects signatures list|add|edit|remove`,
  `projects set-client` and `projects create --client-id`, plus
  `workspaces clients list|create|rename|delete`. Add `notifications digest`,
  `notifications digest set` and `notifications digest preview` for the weekly digest,
  `providers setup` and `providers test` for the platform setup checklist, and
  `settings updates latest` for the newest stable release the server checked. Member updates also
  accept `--can-approve` and `--requires-approval`.

## 0.7.0

### Minor Changes

- 76ae062: Add `publications export-csv` to download project publications as a spreadsheet-ready CSV file, with `--status`, `--channel`, `--from`, `--to`, `--limit` and `--output`.
- b548f65: Add `posts import-csv` to import drafts and scheduled posts in bulk from a CSV file, with `--dry-run` preview and `--confirm` creation.
- ea41a56: Add evergreen recycling: `publications recurrence set --every-days <n> [--max-runs <n>] --confirm` (or `--disable --confirm`) makes a publication repeat automatically after each publish, and Studio gains a calm "Repeat automatically" setting in the publication editor.
- 5106b09: Add `publishers connect-lemmy` so a Lemmy installation URL, community name and access token can connect a channel from the CLI.
- a5a5623: Add a Medium publisher channel. Connect a Medium account with a direct integration token, optionally with a publication ID, from Studio, the HTTP API, MCP, or the new `publishers connect-medium` CLI command, and publish Markdown posts to your profile or that publication.
- 9b214e1: Add `publishers connect-nostr` so a Nostr identity, given as an `nsec1...` or 64 character hex private key, and one to ten `wss://` relays can connect a channel from the CLI. A relay whose host resolves into a private or loopback network is refused.
- Add `notifications settings`, `notifications preference`, `notifications channel set|clear|test`, `notifications devices`, `notifications remove-device` and `notifications rotate-push-key` so the event alerts you receive by e-mail, ntfy, Telegram or the mobile app can be set up and checked from the CLI.
- c1d5481: Add Pinterest publishing: `publishers connect-pinterest` connects a Pinterest board with an access token, and the `pinterest` channel preset is available when creating or upgrading channels.
- c74541d: Add `publishers connect-pixelfed` so a Pixelfed installation URL and personal access token can connect a channel from the CLI.
- Add `inbox list` to read project comments from every channel, newest first, with `--channel`, `--status`, `--search`, `--limit` and `--offset`.
- 314887c: Add a Reddit publisher channel. Connect a subreddit with a direct OAuth access token from Studio, the HTTP API, MCP, or the new `publishers connect-reddit` CLI command, and publish text or link posts to that subreddit.
- 4917075: Add `publishers connect-threads` so a Threads long-lived access token can connect a channel from the CLI.
- 2747eb8: Add TikTok publishing: `publishers connect-tiktok` connects a creator account with an access token, and the `tiktok` channel preset is available when creating or upgrading channels.

## 0.6.0

### Minor Changes

- Add `publishers connect-discourse`, `publishers connect-ghost`, `publishers connect-hashnode`, `publishers connect-matrix`, `publishers connect-micropub`, `publishers connect-misskey`, `publishers connect-slack` and `publishers connect-wordpress`, each taking its credentials through the usual `-file` or `-stdin` options, and `workspaces teams delete`.
- Rename the weekly usage count setting to telemetry in `settings usage-telemetry` help and output. The removed telemetry notice endpoints also drop the `noticeDismissedAt` and `noticeShownAt` fields from the settings responses this CLI prints.

## 0.4.0

### Minor Changes

- c43883d: Add `postdot doctor`, which checks a saved pairing in four read-only steps: the server
  answers, its release is one this CLI is qualified against, the key works with its project
  ceiling and capabilities, and one safe read succeeds. It prints the fix for each failure
  and exits non-zero when a check fails, with `--json` for scripts.

    Add `settings updates get` and `settings updates set`, which read or turn off the Studio
    update notice for the installation.

## 0.3.0

### Minor Changes

- f2072cd: Add `postdot assistant conversation` for shared Assistant conversations: `list`, `get`, `history`, `status`, `search`, `create`, `send`, `update`, `lifecycle`, `stop`, `decide`, `mentions`, `inbox`, `read-all` and `delete`. Every command drives the shared HTTP contract, so results honour the same scope, capability and Labs gates as Studio, and destructive commands require `--confirm`. The API key capability list now also accepts `conversation:write`, `conversation:manage` and `conversation:approve`.

### Patch Changes

- 6a55fd0: Show Assistant browser service readiness and the setup guide in `postdot settings labs list`.

## 0.2.0

### Minor Changes

- e87a376: Configure assistant web search with `postdot settings assistant web-search get`, `set` and
  `test`: choose TinyFish with `--api-key-file` or a SearXNG server you run with
  `--searxng-url`, and set daily budgets with `--searches-per-day` and `--page-reads-per-day`.
  Web search is a Labs feature: turn it on with `postdot settings labs enable assistant-web-search`.
- 44b26ab: Breaking: choose the channel profile preset with `--preset` in `channels create` and
  `channels upgrade-profile`. The preset used to share the name of the global `--profile`
  option that selects a saved connection profile, so the value was read as a profile name
  and the command stopped with `profile_not_found`.
  Replace `--profile <preset>` with `--preset <preset>` in scripts that call these commands.
- List and switch Labs features with `postdot settings labs list`, `enable` and `disable`, search
  your Assistant conversations with `postdot assistant search`, and read or save the Assistant
  instruction for a manual channel with `postdot channels assistant-instruction` and
  `channels set-assistant-instruction` when the Labs feature `assistant-browser` is on.
  `postdot search --query <text> --kind person` or `--kind content` narrows a search to people
  or to content.
- 382c5e4: View or replace Studio error reporting with `postdot settings error-reporting get` and
  `postdot settings error-reporting save`. An installation administrator can choose
  a Sentry-compatible tracker and turn browser error reporting on or off.

### Patch Changes

- 9aa6c8a: Say "installation" instead of "instance" in the CLI package description and in the n8n
  credential's Base URL help text. Commands, options and credential fields are unchanged.

## 0.1.0

### Minor Changes

- 4f7227d: Configure assistant dictation with `postdot settings assistant transcription get`, `set` and
  `test` on a Postdot alpha.11 server. The OpenAI-compatible server address of the assistant and
  of dictation is now `--server-url`: `--base-url` always names the Postdot server.
- 75aceb0: Manage multiple Studio assistant provider connections with `postdot settings assistant connections`
  (`list`, `add`, `update`, `test` and `remove`), choose the installation default with
  `--default-connection` and `--default-model` on `postdot settings assistant set`, and display
  supported reasoning levels in `postdot settings assistant models`.
- 79c3e35: Manage project webhooks, read installation diagnostics, and configure two-factor policy,
  single sign-on and Studio assistant models on a Postdot alpha.10 server.
- aa13468: Inspect and update webhooks, upgrade channel rules, and manage channel sharing,
  project access, publication approvals, tags, and first comments from the CLI.
  Check installation health, look up provider analytics history, and download,
  restore, or delete project media. Connect DEV Community, Discord, Telegram, and
  custom HTTP publishers using credentials from a file or stdin.
- bb50f8d: Add identity image and website commands for projects, workspaces and channels, save a post's
  text and several channel versions in one composition write, and undo a mistaken manual
  publication record.
- face0da: Publish a platform channel by hand: `channels create --profile x --execution-mode manual` keeps
  the platform's limits, thread messages and preview while you post yourself and mark it published.
  `channels upgrade-profile --profile <platform>` gives an existing channel published by hand with
  generic rules the platform's profile; its drafts keep their text as the first message. Both need
  a Postdot server that includes these channels.
- a76490d: Add project guideline commands for reading and updating a project's shared voice, plus installation controls for guideline limits.
- See which channels and projects use a platform application before turning it off with
  `postdot settings provider-applications usage --application <id>`.
- 7e4b0dc: Add offline Bash, Zsh and Fish completion for commands, options and declared choices. Generate a shell script with `postdot completion bash`, `postdot completion zsh` or `postdot completion fish`, then load it explicitly in your shell.

### Patch Changes

- 8e8783d: Describe the packages under Postdot's 0.x stability rules instead of as alpha software, and
  link the stability page from the CLI README.
- 7b7f1dd: Align public packages and validate npm trusted publishing via OIDC.
- f0d74ee: Document the Assistant conversation runtime in `postdot diagnostics checks`. With a
  server that supports this check, live checks and reports show where conversations
  run and the last runtime or relay error.
- 24eea2c: Add `postdot assistant memory list|add|edit|remove|export|clear|enable|disable` to manage the
  preferences the Assistant remembers for you, `postdot settings assistant set --memory on|off`
  with the four memory limits, `postdot settings assistant memory counts|erase` for administrators,
  and the `memory:read` and `memory:write` API key actions. Requires a Postdot 0.1.0-alpha.15
  server.

    Add `postdot assistant memory status` to inspect the personal and installation switches.

- 6d4685e: `postdot settings assistant` and `postdot settings assistant connections` accept `"images": true`
  on a model in `--models` for an OpenAI-compatible server whose model reads images, and mark such
  models with `[images]` when listing connections. Requires a Postdot 0.1.0-alpha.14 server.
- 3116335: The Studio Assistant now requires approval before adding media to an existing post.
  Approval cards show what the action affects, and external links in answers show their host.
- 2b6c6c2: Add `posts pending-quotes list`, `posts pending-quotes add` and `posts pending-quotes remove` to
  keep a quote from another account on a post until it is published and posted by hand.
- 737d832: Add `publications platform-review list` and `publications platform-review resolve` to record the outcome of an uncertain action after checking the platform.
- 83f052c: Add platform edit, pin and unpin, repost and undo repost, and like and unlike commands
  for published channel versions. Expand remote removal beyond the initial three providers.
  Support native quotes when saving channel drafts. X quotes and likes require the
  installation's X API plan to allow them.
- 36f6885: Add `postdot posts cancel --post <id>` to cancel every scheduled channel of a post in one step
  (`--expected-publications` refuses when the scheduled set changed), and `postdot posts duplicate
  --post <id>` to start a new draft post from a cancelled or published one. Requires a Postdot
  0.1.0-alpha.15 server.
- 8c1aa20: Add `postdot posts delete`, `posts restore`, `posts purge --confirm` and `posts trash` to move a
  post to the trash, bring it back, delete it permanently and list the trash. Add `postdot projects
  policy get|set --editors-remove-published on|off` and `postdot settings trash get|set
  --post-retention-days <days>`, and the `publication:delete` API key action. Requires a Postdot
  0.1.0-alpha.15 server.
- 83f052c: Add Mastodon, Facebook and Instagram provider analytics. Expand comment snapshots,
  replies and first comments on supported Facebook, Instagram and DEV channels.
- 7ed2403: Release the public Postdot CLI for Node.js and Bun, with named server profiles, scoped API-key authentication, media operations and publication workflows through the existing API.
- 76311ec: Improve package introductions, setup links and README navigation. Keep CLI connection
  and first-draft instructions ahead of optional shell completion setup.
- 83f052c: Expose project video retention settings and report provider-neutral upload checkpoints,
  processing and source retention. Keep copied first comments when duplicating a post and
  include the new publication lifecycle events in webhook responses.
  Server errors redact credentials carried in provider request URLs and headers.
- bd14ce2: Add `postdot publications remove-remote --publication <id> [--expected-external-id <id>] --confirm`
  to delete a published Mastodon, X or Bluesky post on its platform, and the
  `publication:remove_remote` API key action. Requires a Postdot 0.1.0-alpha.15 server.
- 5106a76: Postdot Studio now shows per-conversation Assistant model usage and refreshes model and
  conversation lists from the Assistant event stream. The Assistant CLI settings commands
  continue to use the existing settings endpoints.
- 40d76a4: Remove the legacy single-provider flags (`--provider`, `--server-url`, `--model`, `--models`,
  `--context-window`, `--default-context-window`, `--api-key-file`, `--api-key-stdin`,
  `--remove-api-key`) from `postdot settings assistant set` and remove `postdot settings assistant
  test`. Manage provider connections with `postdot settings assistant connections
  list|add|update|test|remove`. Add `--post <id>` to `postdot publications list`. Requires a Postdot
  0.1.0-alpha.15 server.
- be61abe: `posts create` and `posts compose` explain how to write threads, replies and quotes in their own
  fields, and name the channels whose text still holds `[Post 1/3]`-style markers. The proposed
  split is in `structureWarnings` with `--json`.
- bb1edc5: Add manual X and LinkedIn analytics commands and provider application flags for metered
  reads, Community Management approval, and restricted member-feed access.
- 61b09ef: Add `postdot media retention get|set --temporary on|off` to choose whether a video moves to the
  trash after confirmed delivery, `postdot settings media get|set` for the media budget
  (`--max-source-bytes`, `--no-budget`) and temporary video retention (`--video-retention-days`),
  and accept `--profile youtube` in `postdot channels create`. Requires a Postdot server with
  YouTube publishing.

## 0.1.0-alpha.12

### Minor Changes

- face0da: Publish a platform channel by hand: `channels create --profile x --execution-mode manual` keeps
  the platform's limits, thread messages and preview while you post yourself and mark it published.
  `channels upgrade-profile --profile <platform>` gives an existing channel published by hand with
  generic rules the platform's profile; its drafts keep their text as the first message. Both need
  a Postdot server that includes these channels.

### Patch Changes

- 2b6c6c2: Add `posts pending-quotes list`, `posts pending-quotes add` and `posts pending-quotes remove` to
  keep a quote from another account on a post until it is published and posted by hand.
- 737d832: Add `publications platform-review list` and `publications platform-review resolve` to record the outcome of an uncertain action after checking the platform.
- be61abe: `posts create` and `posts compose` explain how to write threads, replies and quotes in their own
  fields, and name the channels whose text still holds `[Post 1/3]`-style markers. The proposed
  split is in `structureWarnings` with `--json`.
- bb1edc5: Add manual X and LinkedIn analytics commands and provider application flags for metered
  reads, Community Management approval, and restricted member-feed access.

## 0.1.0-alpha.11

### Minor Changes

- a76490d: Add project guideline commands for reading and updating a project's shared voice, plus installation controls for guideline limits.

### Patch Changes

- 24eea2c: Add `postdot assistant memory list|add|edit|remove|export|clear|enable|disable` to manage the
  preferences the Assistant remembers for you, `postdot settings assistant set --memory on|off`
  with the four memory limits, `postdot settings assistant memory counts|erase` for administrators,
  and the `memory:read` and `memory:write` API key actions. Requires a Postdot 0.1.0-alpha.15
  server.

    Add `postdot assistant memory status` to inspect the personal and installation switches.

- 83f052c: Add platform edit, pin and unpin, repost and undo repost, and like and unlike commands
  for published channel versions. Expand remote removal beyond the initial three providers.
  Support native quotes when saving channel drafts. X quotes and likes require the
  installation's X API plan to allow them.
- 36f6885: Add `postdot posts cancel --post <id>` to cancel every scheduled channel of a post in one step
  (`--expected-publications` refuses when the scheduled set changed), and `postdot posts duplicate
  --post <id>` to start a new draft post from a cancelled or published one. Requires a Postdot
  0.1.0-alpha.15 server.
- 8c1aa20: Add `postdot posts delete`, `posts restore`, `posts purge --confirm` and `posts trash` to move a
  post to the trash, bring it back, delete it permanently and list the trash. Add `postdot projects
  policy get|set --editors-remove-published on|off` and `postdot settings trash get|set
  --post-retention-days <days>`, and the `publication:delete` API key action. Requires a Postdot
  0.1.0-alpha.15 server.
- 83f052c: Add Mastodon, Facebook and Instagram provider analytics. Expand comment snapshots,
  replies and first comments on supported Facebook, Instagram and DEV channels.
- 83f052c: Expose project video retention settings and report provider-neutral upload checkpoints,
  processing and source retention. Keep copied first comments when duplicating a post and
  include the new publication lifecycle events in webhook responses.
  Server errors redact credentials carried in provider request URLs and headers.
- bd14ce2: Add `postdot publications remove-remote --publication <id> [--expected-external-id <id>] --confirm`
  to delete a published Mastodon, X or Bluesky post on its platform, and the
  `publication:remove_remote` API key action. Requires a Postdot 0.1.0-alpha.15 server.
- 40d76a4: Remove the legacy single-provider flags (`--provider`, `--server-url`, `--model`, `--models`,
  `--context-window`, `--default-context-window`, `--api-key-file`, `--api-key-stdin`,
  `--remove-api-key`) from `postdot settings assistant set` and remove `postdot settings assistant
  test`. Manage provider connections with `postdot settings assistant connections
  list|add|update|test|remove`. Add `--post <id>` to `postdot publications list`. Requires a Postdot
  0.1.0-alpha.15 server.
- 61b09ef: Add `postdot media retention get|set --temporary on|off` to choose whether a video moves to the
  trash after confirmed delivery, `postdot settings media get|set` for the media budget
  (`--max-source-bytes`, `--no-budget`) and temporary video retention (`--video-retention-days`),
  and accept `--profile youtube` in `postdot channels create`. Requires a Postdot server with
  YouTube publishing.

## 0.1.0-alpha.10

### Patch Changes

- 6d4685e: `postdot settings assistant` and `postdot settings assistant connections` accept `"images": true`
  on a model in `--models` for an OpenAI-compatible server whose model reads images, and mark such
  models with `[images]` when listing connections. Requires a Postdot 0.1.0-alpha.14 server.
- 3116335: The Studio Assistant now requires approval before adding media to an existing post.
  Approval cards show what the action affects, and external links in answers show their host.
- 5106a76: Postdot Studio now shows per-conversation Assistant model usage and refreshes model and
  conversation lists from the Assistant event stream. The Assistant CLI settings commands
  continue to use the existing settings endpoints.

## 0.1.0-alpha.9

### Patch Changes

- f0d74ee: Document the Assistant conversation runtime in `postdot diagnostics checks`. With a
  server that supports this check, live checks and reports show where conversations
  run and the last runtime or relay error.

## 0.1.0-alpha.8

### Minor Changes

- 75aceb0: Manage multiple Studio assistant provider connections with `postdot settings assistant connections`
  (`list`, `add`, `update`, `test` and `remove`), choose the installation default with
  `--default-connection` and `--default-model` on `postdot settings assistant set`, and display
  supported reasoning levels in `postdot settings assistant models`.
- See which channels and projects use a platform application before turning it off with
  `postdot settings provider-applications usage --application <id>`.

## 0.1.0-alpha.7

### Minor Changes

- 4f7227d: Configure assistant dictation with `postdot settings assistant transcription get`, `set` and
  `test` on a Postdot alpha.11 server. The OpenAI-compatible server address of the assistant and
  of dictation is now `--server-url`: `--base-url` always names the Postdot server.
- aa13468: Inspect and update webhooks, upgrade channel rules, and manage channel sharing,
  project access, publication approvals, tags, and first comments from the CLI.
  Check installation health, look up provider analytics history, and download,
  restore, or delete project media. Connect DEV Community, Discord, Telegram, and
  custom HTTP publishers using credentials from a file or stdin.

## 0.1.0-alpha.6

### Minor Changes

- 79c3e35: Manage project webhooks, read installation diagnostics, and configure two-factor policy,
  single sign-on and Studio assistant models on a Postdot alpha.10 server.

## 0.1.0-alpha.5

### Minor Changes

- bb50f8d: Add identity image and website commands for projects, workspaces and channels, save a post's
  text and several channel versions in one composition write, and undo a mistaken manual
  publication record.

## 0.1.0-alpha.4

### Patch Changes

- 76311ec: Improve package introductions, setup links and README navigation. Keep CLI connection
  and first-draft instructions ahead of optional shell completion setup.

## 0.1.0-alpha.3

### Patch Changes

- 7b7f1dd: Align public packages and validate npm trusted publishing via OIDC.

## 0.1.0-alpha.2

### Minor Changes

- 7e4b0dc: Add offline Bash, Zsh and Fish completion for commands, options and declared choices. Generate a shell script with `postdot completion bash`, `postdot completion zsh` or `postdot completion fish`, then load it explicitly in your shell.

## 0.1.0-alpha.1

### Patch Changes

- Release the public Postdot CLI for Node.js and Bun, with named server profiles, scoped API-key authentication, media operations and publication workflows through the existing API.
