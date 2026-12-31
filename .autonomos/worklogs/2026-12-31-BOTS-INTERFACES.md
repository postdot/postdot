# Bots in the API, MCP and CLI

The authenticated routes now serve the API reference, the MCP catalog and the typed CLI.
Keys need every assigned project. A key cannot choose a permission level, remember consent
or accept a proposed bot. Only a key for all projects can accept a new project.
The Studio Assistant keeps its existing rights.

The bot route tests passed on SQLite and PostgreSQL. The PostgreSQL run also covered MCP
and the CLI tests. Removing the guard on proposed bots made the approval test fail.
The local CLI exercised creation, changes, pause, resume, conversation, wake-ups and removal
against the SQLite fixture. No live accounts or devices were used.
