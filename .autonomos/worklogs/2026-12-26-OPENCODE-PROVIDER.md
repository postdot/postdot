# OPENCODE-PROVIDER: OpenCode Models and OpenCode Go for the Assistant

- What and why: SPEC-019, "OpenCode Models and OpenCode Go". Migration 0112 widens the CHECK on the
  provider of a connection.
- Proof: `opencode.test.ts` (the four protocols, user agent, session, free models, silent service),
  `settings-routes.test.ts` (refusal before saving), `assistant-connections-store.test.ts` (keys survive
  the migration, SQLite and PostgreSQL).
- Tried on a disposable server whose `opencode.ai` was a script serving the real public lists: Studio
  form and picker, a conversation with a tool, API, CLI and MCP.
- Tried on the phone (emulator): the form with both entries, and the picker.
- Not tried: the real service with a key.
