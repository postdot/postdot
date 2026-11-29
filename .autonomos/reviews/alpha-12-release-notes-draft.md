# 0.1.0-alpha.12 release notes (draft)

## Assistant

- The Assistant is now always reachable from the sidebar (expanded, collapsed and on phones), even
  before a model is configured. When no model is ready yet, the empty state explains why:
  administrators get a direct link to **Settings**, **Installation**, **Assistant**, and other
  people are told to ask an administrator. Saving assistant or dictation settings refreshes the
  shell right away without reloading the page.
- Configure several assistant model providers on **Settings**, **Installation**, **Assistant**
  (OpenAI, Anthropic, OpenRouter and OpenAI-compatible servers), each with its own encrypted API
  key, server address, enabled models and limits. Choose any enabled model as the installation
  default. Disabling or removing a connection used by existing conversations opens a confirmation
  dialog naming how many conversations are affected and explaining that they keep their history and
  will ask to pick another model.
- Switch provider, model and supported reasoning level directly from a searchable picker in the
  Assistant composer, remembered per conversation. Desktop shows enabled connections in a side
  rail; narrow screens show filter chips. New conversations start on the installation default. If a
  conversation's connection or model is later disabled or removed, Studio offers a one-click switch
  to the installation default or another available model.
- Security hardening for multi-provider connections: per-connection API key and origin binding
  carries a saved key over only when the provider and server origin stay the same, and server
  address validation blocks all of `169.254.0.0/16` (including IPv4-mapped IPv6) and `fe80::/10`
  in addition to cloud metadata hosts.

## Studio

- Studio now uses a classic shell layout without the floating inset frame or edge overlay that
  could scroll over the sticky header. Pages scroll in the window beneath an opaque sticky header
  with a hairline bottom border across overview, queue, the post editor, settings, the Assistant
  split view and phones.
- Installation settings are split into named pages in the settings sidebar: **General**,
  **Sign-in and security**, **Email** and **Assistant** now appear before **People**,
  **Platforms** and **Diagnostics**, each with its own save bar. Search and the command palette
  reach every page, and searching for "AI" finds the Assistant page in every language. The
  former **System** address (`/dashboard/settings`) opens **General**, keeps the selected
  workspace and project, and sends links to a former section to its new page.
- Confirmation dialogs that state consequences and the way back now guard security and lifecycle
  changes: requiring two-factor authentication for everyone (with an inline **Set up yours first**
  flow for administrators who have not enrolled yet), turning off active single sign-on, turning
  off email delivery, disabling an installation member, removing a workspace member and disabling
  an active platform application (which checks and shows how many connected channels and projects
  depend on it).
- Disabling your own two-factor authentication now clears all trusted devices across browsers and
  explains that turning it back on requires scanning a new QR code and saving new backup codes.
  Regenerating backup codes and removing a passkey also say what is lost before they apply, and
  The required two-factor setup page still offers **Sign out**.

## API, MCP and CLI

- Manage multiple assistant provider connections through the API (`GET` and
  `POST /api/settings/assistant/connections`, `PUT` and
  `DELETE /api/settings/assistant/connections/:id`, `POST /api/settings/assistant/connections/test`),
  MCP (`list_assistant_connections`, `create_assistant_connection`, `update_assistant_connection`,
  `delete_assistant_connection`, `test_assistant_connection`) and `@postdot/cli`
  (`postdot settings assistant connections list|add|update|test|remove`, plus `--default-connection`
  and `--default-model` on `postdot settings assistant set`).
- `GET /api/settings/assistant/models` and `postdot settings assistant models` now report supported
  `reasoningLevels` per catalog model. `PATCH /api/assistant/conversations/:id` accepts
  `connectionId`, `model` and `reasoningLevel`.
- `PUT /api/settings/assistant` and `POST /api/settings/assistant/test` remain thin aliases for the
  default connection for one release so existing scripts continue to work.
- Check which connected channels and projects use a platform application before disabling it via
  `GET /api/settings/provider-applications/:applicationId/usage` (`instance:admin`), MCP
  (`get_provider_application_usage`) and
  `postdot settings provider-applications usage --application <id>`.

## Self-hosting

- Back up your database and media and preserve your deployment secrets before upgrading from
  `0.1.0-alpha.11`.
- Portable migration `0015_assistant_connections` applies automatically on startup. It is strictly
  expand-only: it creates `assistant_provider_connections` and `installation_assistant_config` and
  adds `connection_id` and `reasoning_level` to `assistant_conversations` and
  `assistant_model_preferences`, without modifying or dropping the previous
  `installation_assistant_settings` table.
- On first startup after migration `0015`, any saved single-provider configuration migrates
  atomically into connection `default` and backfills existing conversations and preferences.
  Subsequent edits to the `default` connection keep the legacy `installation_assistant_settings`
  row in sync, and deleting `default` or clearing its key removes the legacy row or clears its key
  so rotated or revoked keys are never retained in backups, transfers or rollbacks. Rolling back
  to `0.1.0-alpha.11` restores the configuration mirrored in the legacy row.
- Environment variables (`POSTDOT_ASSISTANT_*`) continue to seed an in-memory `deployment`
  connection only while no database assistant configuration has been saved yet.

## Fixes

- Switch controls now scale track, thumb and travel in one unit system (`rem`) so the thumb gap
  stays even at every browser font size and zoom level, alongside matching unit fixes in tabs,
  field choices, tooltips and crop controls.
- Saving email delivery or **Platforms** settings refreshes notification preferences and
  channel creation readiness right away, and switching Studio languages refreshes installation
  settings forms cleanly.
- Two-factor authentication prompts in German now use formal address consistently.
- Updating assistant connections checks that the connection still exists so a stale cache cannot
  resurrect a deleted connection, and creating a connection through the legacy endpoint after
  deleting all connections assigns a fresh UUID.

## Documentation and release process

- Updated `RELEASING.md` so CI runs the long browser, PostgreSQL and production image backup and
  restore checks on a draft release pull request while the readiness review runs locally, and so
  the review closes the open GitHub issues the release fixes.
- Refreshed product screenshots, documentation guides, client references and skills for the classic
  shell layout, split installation settings and multi-provider assistant.
- Recorded an exploratory study on UI SDK patterns for an agent-driven Studio.
