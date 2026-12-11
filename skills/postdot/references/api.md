# API access for Postdot 0.5.0

Set `POSTDOT_URL` to the chosen installation origin and `POSTDOT_API_KEY` through the
agent's private secret mechanism or operator-controlled environment. Do not ask
for a key in chat, put it into command arguments or print the environment.
An authorized human creates a suitably scoped key in Studio's personal settings.
HTTPS is required off loopback. The helper refuses redirects so credentials do
not follow an unexpected endpoint. It makes one request, with a 30-second limit,
and never automatically retries a write.

Resolve `SKILL_DIR` to the installed `postdot` skill directory. Then:

```sh
python3 "$SKILL_DIR/scripts/request.py" GET /api/projects
python3 "$SKILL_DIR/scripts/request.py" GET "/api/projects/$PROJECT_ID/channels"
python3 "$SKILL_DIR/scripts/request.py" GET "/api/projects/$PROJECT_ID/channels/$CHANNEL_ID/profile"
python3 "$SKILL_DIR/scripts/request.py" GET "/api/projects/$PROJECT_ID/publishers"
```

Only use IDs returned by the selected installation. The helper accepts JSON files or
stdin for JSON writes. Exit 0 means HTTP success, not publication delivery. Exit 1
means HTTP/transport failure; exit 2 means invalid local input. For HTTP failures
it reports status and API error code without echoing arbitrary server messages.
A transport failure has unknown write outcome. stdout can contain private project
content on successful reads; inspect it privately and summarize only needed facts.

`/openapi/json` on the running installation supplies the full contract. Postdot
`0.1.0-alpha.15` serves MCP at `/mcp` (when `POSTDOT_MCP_ENABLED` is enabled, the
default) and publishes the standalone `@postdot/cli` npm package (Node.js 24+).
The published application container contains the server/maintenance executable,
not the CLI.

To use the CLI, install `@postdot/cli` (`postdot --help`, `postdot projects list
--json`) or run `bun run postdot` in an existing source checkout. Do not install
an unrelated `postdot` package or clone a whole development environment just to
perform an HTTP request. The full CLI guide is at
https://postdot.app/docs/cli-reference/.

## Identity images

Read [identity images](identity-images.md) for website, upload, image URL,
favicon and removal operations on projects, workspaces and channels (available
from `0.1.0-alpha.8`).

## Request body limits (from alpha.11)

Standard API requests, including Better Auth and assistant chat routes, accept
up to 16 MiB (16,777,216 bytes) before parsing and return HTTP 413 with
`payload_too_large` when exceeded. Streaming media uploads, avatars, identity
images, dictation audio (up to 12 MiB) and MCP keep their own bounds.

## Administration, events and assistant

- Project owners with `webhook:manage` can create, test, pause and resume project
  subscriptions, inspect or update them, rotate signing secrets, and inspect or replay
  deliveries. Use `webhooks show|update|rotate-secret` or
  `get_webhook`, `update_webhook`, and `rotate_webhook_secret`.
  Confirm MCP updates and rotations before calling. See
  the [webhook guide](https://postdot.app/docs/webhooks) for event names.
- Use an installation administrator’s key with `instance:admin` and no project
  restriction for sign-in, Diagnostics, platform applications and assistant model
  settings. The Assistant API exposes `GET` and `PUT /api/settings/assistant`
  (enabled flag, `defaultConnectionId`, `defaultModel` and limits),
  `GET /api/settings/assistant/models` (with `reasoningLevels` per model) and, from
  alpha.12, several model provider connections: `GET` and
  `POST /api/settings/assistant/connections`, `PUT` and
  `DELETE /api/settings/assistant/connections/:id` and
  `POST /api/settings/assistant/connections/test`. From alpha.14, a model on an
  OpenAI-compatible connection may set `"images": true` when it accepts image input
  (off by default; catalog providers use their catalog capability).
- MCP offers `get_assistant_settings`, `save_assistant_settings`,
  `list_assistant_models` and, from alpha.12,
  `list_assistant_connections`, `create_assistant_connection`,
  `update_assistant_connection`, `delete_assistant_connection` and
  `test_assistant_connection`. The CLI uses `postdot settings assistant
  get|set|models` and `postdot settings assistant connections
  list|add|update|test|remove`; choose the installation default with
  `--default-connection` and `--default-model`, and an OpenAI-compatible model
  server address with `--server-url` (`--base-url` selects the Postdot server).
  Pass provider credentials through a private file or stdin. Conversations run in
  Studio, where people pick the provider, model and reasoning level.
- From alpha.12, check which connected channels and projects use a platform
  application before disabling it: `GET
  /api/settings/provider-applications/:applicationId/usage`, MCP
  `get_provider_application_usage`, or `postdot settings provider-applications
  usage --application <id>`.
- From alpha.11, dictation settings use `GET` and
  `PUT /api/settings/assistant/transcription` and
  `POST /api/settings/assistant/transcription/test`, MCP tools
  `get_transcription_settings`, `save_transcription_settings` and
  `test_transcription_settings`, and CLI
  `postdot settings assistant transcription get|set|test` (also using
  `--server-url`). Postdot keeps no audio.

## Channel rules, media, and analytics

Inspect a channel with `postdot channels profile` or `get_channel_profile_state`.
Use `channels upgrade-profile --confirm` or `upgrade_channel_profile` with
`confirm: true` to apply current built-in rules. Workspace channel operations
are under `workspaces channels` in the CLI and use workspace-specific MCP tools.

Use `media download` to stream verified bytes to a new local file. Both clients
can inspect media usage and manage deletion or restoration. Use `analytics` in
the CLI or the provider analytics tools in MCP to read metric history.

## Publishing and engagement in alpha.15

Use `postdot posts trash` or MCP `list_trashed_posts` to find recoverable posts.
For platform edit, pin, removal, comments, repost or like operations, read the
[CLI reference](https://postdot.app/docs/cli-reference) or
[MCP reference](https://postdot.app/docs/mcp) and check the publication's current
capabilities. Confirm the exact target and content before dispatch. Reuse an
action's request ID after an uncertain result when its contract supports that.
The legacy single-provider Assistant fields and test alias were removed in alpha.15.
Use the connection APIs above.
