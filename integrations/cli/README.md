# Postdot CLI

Manage your Postdot publications from the terminal.

[CLI reference](https://postdot.app/docs/cli-reference/) ·
[Install Postdot](https://postdot.app/docs/installation/) ·
[Report an issue](https://github.com/postdot/postdot/issues)

Start with [installation](#install), [connect your installation](#connect-to-an-installation)
and [create a draft](#create-a-draft). For scripts, see [automation](#run-in-automation).

## Install

The installed `postdot` command requires Node.js 24 or later:

```sh
npm install --global @postdot/cli
postdot --help
```

With Bun, run the same package explicitly through Bun:

```sh
bunx --bun --package @postdot/cli postdot --help
```

## Connect to an installation

Create an API key in your installation's Studio. Give it read access to the project
and permission to perform the operations you need. Add a server profile and an
optional default project:

```sh
postdot config add work --url https://postdot.example.com --project PROJECT_ID
postdot auth login
postdot auth status
postdot projects list
postdot media policy --json
postdot media upload --file image.png --content-type image/png
```

The first profile becomes active. `auth login` asks for the key without displaying
it, checks it against the server and saves it locally. It also accepts
`--token-stdin` for a key supplied by a secret manager. Keys are stored in a separate,
unencrypted file with user-only permissions. Persistent key storage is currently
implemented for POSIX systems; on Windows, use `POSTDOT_API_KEY` until credential
storage has been qualified there.

## Use multiple installations

```sh
postdot config add staging --url https://staging.example.com
postdot config use staging
postdot auth login
postdot config set-project PROJECT_ID
postdot config list
postdot --profile work projects list
```

`config set-project` without an identifier clears the selected profile's default
project. `config remove NAME` removes that profile and its locally saved key.
`auth logout` removes only the selected profile's local key; revoke the server key
in Studio if needed. An exported `POSTDOT_API_KEY` remains active after logout.

Command flags override environment variables, which override profile defaults.
For remote commands, `--base-url` and `POSTDOT_URL` select a server for one invocation. A different server
origin does not inherit the active profile's saved key or project. Use a separate
profile or supply explicit environment credentials for that server.

## Run in automation

Set `POSTDOT_URL`, `POSTDOT_API_KEY` and, optionally, `POSTDOT_PROJECT` in your job's
environment. Environment credentials need no login and are not written to disk.
Pass `--json` for a JSON result on stdout. Failed commands write a JSON error to
stderr and return a nonzero exit code.

Use `POSTDOT_PROFILE` or `--profile` to select a saved profile. Configuration lives
in the platform's user configuration directory. `POSTDOT_CONFIG_DIR` or
`--config-dir` selects an absolute configuration directory for an isolated job.

## Create a draft

Choose an existing manual channel in Studio, then inspect its content contract:

```sh
postdot channels list
postdot channels profile --channel CHANNEL_ID --json
```

Save this as `post.json`, replacing `CHANNEL_ID` with that manual channel's identifier:

```json
{
    "sourceContent": {
        "body": { "format": "plain_text", "text": "The release is ready." },
        "media": []
    },
    "publications": [{ "channelId": "CHANNEL_ID", "deliveryMode": "manual" }]
}
```

```sh
postdot posts create --input post.json --json
postdot publications list --json
postdot publications show --publication PUBLICATION_ID --json
```

Creation returns the post and its publication identifiers. It creates a draft when
no scheduled time is supplied. Use `--input -` to read the same JSON from stdin.
File and stdin input must contain one UTF-8 JSON object, at most 1 MiB.

For an automated destination, inspect its profile and connection readiness with
`channels profile` and `publishers list`; use the content fields and delivery mode
supported by that destination.

## Edit and schedule a publication

`publications show` returns the current `editor.draft.revision`. To edit that draft,
put its expected revision and new destination content in `draft.json`:

```json
{
    "expectedRevision": 1,
    "targetContent": { "body": "Updated release announcement.", "media": [] }
}
```

Replace `1` with the revision you inspected, then save:

```sh
postdot publications save --publication PUBLICATION_ID --input draft.json --json
```

Saving returns the new revision. Use that revision to promote and schedule the draft:

```sh
postdot publications promote --publication PUBLICATION_ID --expected-revision DRAFT_REVISION --at EPOCH_MS
postdot publications schedule --publications PUBLICATION_ID --at EPOCH_MS
postdot publications cancel --publications PUBLICATION_ID
```

`EPOCH_MS` is the scheduled Unix time in milliseconds. `schedule` and `cancel`
accept comma-separated publication identifiers. A stale draft is refused; inspect
it before choosing what to save. `move --input` requires the current source, draft,
destination and scheduling revisions from `show`.

For manual work, `publications due` lists publications awaiting completion.
`publications publish --publication ID` records that you published the content
manually; it does not send the content to a provider.
`publications undo-publish --publication ID` withdraws that record when it was a
mistake; the publication is due by hand again.

## Inspect failures and explicit exceptions

The CLI preserves the server's error code and message. JSON errors include HTTP
status under `error.details.status`, with structured server context under
`error.details.server`. A cadence conflict includes its warnings and confirmation
there. Review them before explicitly resubmitting: use `--cadence-confirmation` for
promote/schedule/retry, or `cadenceConfirmation` in the input for create/move.

`publications cadence` inspects dispatch timing and its interval confirmation.
`override-cadence --confirmation VALUE` requests one explicit interval exception;
provider limits still apply.

A transport failure can leave an accepted write without an acknowledgement. The CLI
does not replay it. Inspect the publication before deciding whether to retry.
`publications retry` requests a retry for an eligible failed automatic publication.
For uncertain delivery, verify the outcome before using `publications reconcile`
with `--resolution published --external-id ID` or
`--resolution failed --error-message TEXT`.

## Work with media

```sh
postdot media policy --json
postdot media upload --file image.png --content-type image/png --json
postdot media list --json
postdot media show --asset ASSET_ID --json
postdot media download --asset ASSET_ID --output image.png
postdot media import-url --url https://images.example.com/image.png --json
```

Upload reserves an asset, transfers its bytes and asks the server to finalize it.
If a transfer fails, the error retains the asset and intent identifiers.
`media finalize --intent INTENT_ID` explicitly finalizes a known intent.
URL imports can remain pending; inspect the asset rather than assuming it is ready.
Publication and media lists return one page and a continuation cursor; pass that
cursor with `--cursor` for the next page.

## Send project events to a tool

```sh
postdot webhooks create --url https://hooks.example.com/postdot \
    --events publication.due,publication.published --json
postdot webhooks show --webhook WEBHOOK_ID
postdot webhooks update --webhook WEBHOOK_ID --events publication.published --confirm
postdot webhooks test --webhook WEBHOOK_ID
postdot webhooks deliveries --webhook WEBHOOK_ID
```

`create` prints the signing secret once. The key needs the `webhook:manage`
capability. See the [webhooks guide](https://postdot.app/docs/webhooks/).

## Permissions and command help

Use a key with `project:read` for discovery and inspection,
`publication:manage` to prepare drafts and compositions, `publication:dispatch`
for scheduling and completion, `media:manage` for uploads/imports, and
`project:manage` / `channel:manage` / `workspace:manage` / `api_key:manage` /
`instance:admin` for identity images and administration commands (`instance`,
`access`, `api-keys`, `workspaces`, `settings`). Existing project roles, key
project scope and server rules also apply.

Make a key with `postdot api-keys create --autonomy drafts|asks|full`. `asks` is the
default; add `--administration` only when the key should manage people, keys and settings.
`postdot doctor` tells what the key itself may do.

Run `postdot --help` or `postdot publications promote --help` for command-specific
options. `posts compose` saves post text and channel drafts together, `posts cancel`
cancels every scheduled channel of a post in one step, `posts duplicate` starts a
new draft post from an existing one, and
`projects`, `workspaces` and `channels` include website and identity image
commands. Use `projects create`, `channels create`, and `workspaces channels`
to set up destinations and share channels. `channels create --execution-mode manual`
keeps a platform's rules for a channel you publish by hand. Use
`channels upgrade-profile --confirm` to apply shipped channel rules, or add
`--preset <platform>` to give a generic channel published by hand a platform's rules,
and `publications approvals --help` to review
approval actions. The `analytics` group reads Postdot and provider metrics, including
Mastodon, Facebook and Instagram snapshots on supporting servers.

On an alpha.15 server, use `postdot posts trash` to find recoverable posts and
`postdot posts restore --help` to bring one back. Run `postdot publications --help` for
editing, pinning, reposting, liking, reading comments or removing a channel version
on its platform. Available actions depend on the connection and permissions. Inspect
the publication and review the target before confirming a platform write.
See the [CLI reference](https://postdot.app/docs/cli-reference/) for request IDs,
quotes, project guidelines, Assistant memory and media retention.

Run `postdot projects audit --limit 20` for the latest audit events. Use
`postdot projects activity` to see who changed a post or channel.

For a connection that needs browser approval, run
`postdot channels connect-link --channel CHANNEL_ID` and give the link to the
account owner. They approve access in their browser.
For DEV Community, Telegram, Discord and custom HTTP connections, run
`postdot publishers --help` and supply credentials via files or stdin.

## Shell completion

Complete commands, options and declared choices in Bash, Zsh or Fish 4+.
For example, Tab can expand `postdot publications sh` to `show` and
`--resolution=p` to `--resolution=published`. Completion stays offline and does
not read saved credentials or query project/account names.

The generated script uses the runtime and installed CLI that generated it. This
also supports an explicit Bun invocation. Regenerate the script after upgrading
or moving the CLI or runtime. The commands below print scripts; they do not edit
shell startup files.

### Bash

```sh
mkdir -p ~/.local/share/postdot
postdot completion bash > ~/.local/share/postdot/completion.bash
source ~/.local/share/postdot/completion.bash
```

For later sessions, add the `source` line to your `~/.bashrc`.

### Zsh

```sh
mkdir -p ~/.local/share/postdot
postdot completion zsh > ~/.local/share/postdot/completion.zsh
autoload -Uz compinit
compinit
source ~/.local/share/postdot/completion.zsh
```

Add the `source` line to `~/.zshrc` after your existing `compinit` setup.

### Fish

```fish
mkdir -p ~/.config/fish/completions
postdot completion fish > ~/.config/fish/completions/postdot.fish
source ~/.config/fish/completions/postdot.fish
```

Fish loads this completion file in later sessions. `postdot completion bash --json`
returns one JSON object with `shell` and `script` for tools that need to save the
script themselves.

## Configure Studio's assistant

Use a key owned by an installation administrator with `instance:admin` and no
project restriction. With `postdot settings assistant --help`, you can manage
multiple model provider connections, list provider models with their supported
reasoning levels, set the installation default and test connections without
saving.

```sh
postdot settings assistant get
postdot settings assistant models --provider openai
postdot settings assistant connections add --provider openai --label "OpenAI" \
  --models '[{"id":"gpt-4.1-mini","note":"Drafting"}]' --default-model gpt-4.1-mini \
  --api-key-file ./model-provider-key
postdot settings assistant set --enable
postdot settings assistant connections test CONNECTION_ID
```

For an OpenAI-compatible model server, pass `--server-url` (`--base-url` always selects the
Postdot server), and add `"images": true` to a model in `--models` when it reads images (Postdot
0.1.0-alpha.14 or later). Configure dictation with `postdot settings assistant transcription get`, `set`
and `test`:

```sh
postdot settings assistant transcription set --enable --provider openai-compatible \
  --server-url http://speaches:8000/v1 --model Systran/faster-whisper-small --max-seconds 120
postdot settings assistant transcription test
```

Administrators turn on Assistant memory and set its limits with `settings assistant set`;
they see how many preferences each member saved, never their text:

```sh
postdot settings assistant set --memory on --memory-entries-all 20 --memory-characters-all 1600
postdot settings assistant memory counts
postdot settings assistant memory erase --user USER_ID --confirm
```

## Your Assistant memory

The Assistant and connected agents apply the preferences you save, such as your tone or the
length of your posts. A key needs `memory:read` to read them and `memory:write` to change them,
unless it allows every action.

```sh
postdot assistant memory enable
postdot assistant memory add --topic tone --statement "Friendly, no exclamation marks."
postdot assistant memory add --topic length --project PROJECT_ID --statement "Keep posts short."
postdot assistant memory list --project PROJECT_ID
postdot assistant memory export
```

See the [Assistant guide](https://postdot.app/docs/assistant/) for setup and supported providers.

## Shared Assistant conversations

With the `shared-assistant-conversations` Labs feature on, `postdot assistant conversation`
works with conversations several people share. Every read is limited to your live project
roles and your key's capabilities, and search ranks and counts after that limit is applied.

```sh
postdot assistant conversation list --project PROJECT_ID
postdot assistant conversation history --conversation CONVERSATION_ID --after 12
postdot assistant conversation search --query "launch plan"
postdot assistant conversation send --conversation CONVERSATION_ID --send-id SEND_ID --message "Add the launch date."
postdot assistant conversation inbox --unread
```

Commands cover `list`, `get`, `history`, `status`, `search`, `create`, `send`, `update`,
`lifecycle`, `stop`, `decide`, `join`, `leave`, `models`, `mentions`, `inbox`, `read`, `read-all`
and `delete`. Use `read --conversation CONVERSATION_ID --position POSITION --confirm`
to mark one mention as read. Use `read-all --confirm` for the whole inbox.

A key needs `conversation:read`, `conversation:write`,
`conversation:manage` or `conversation:approve` for the matching command. If the key covers
only some projects, pass `--project` to `list` and `search`.

## Campaigns, feeds, archives, automations and budgets

Marketing tools are opt-in per project. With them on (`postdot projects marketing set
--enabled on --confirm`), `postdot projects campaigns list|create|update|delete` manages
campaigns whose names feed `utm_campaign` at publish time, and `postdot projects utm-preview`
previews a tracked link. `postdot feeds list|add|rename|pause|resume|remove|items|switch` follows a
project's RSS and Atom feeds; new items become draft posts and nothing publishes on its own.
`postdot exports list|start|get|download|import` exports a project as a zip archive or imports
one as a new project.

`postdot automations list|create|get|update|delete|run|runs` manages agentic automations
(manual, scheduled or event triggers; `--trigger event --event-kind
comment_received|publication_failed|feed_item` for event triggers). `delete` and `run`
require `--confirm`, and a run refused by the kill switch or a spent budget is recorded in
the run history. Installation administrators read this month's assistant token usage with
`postdot settings assistant usage` and save caps or the automations kill switch with
`postdot settings assistant budgets set --confirm`.

## Help and license

This package follows Postdot's 0.x [stability](https://postdot.app/docs/stability) rules. See the [CLI reference](https://postdot.app/docs/cli-reference/)
for the command reference and [GitHub Discussions](https://github.com/postdot/postdot/discussions)
for questions. When reporting an issue, include CLI and server versions and remove
credentials and private content.

Licensed under [AGPL-3.0-only](https://github.com/postdot/postdot/blob/main/integrations/cli/LICENSE).
