# @postdot/cli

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
