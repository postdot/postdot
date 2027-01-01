# Google Drive project files

[ADR-127](../decisions/ADR-127-google-drive-project-files.md) records the hosted
picker choice and the read boundary. The server and CLI now share selected files
through connected page sources. No screen change.

The edge fake covers consent, selection, reading, renewal and removal. Removing the
selection check let an unselected file through and failed the test. SQLite and
PostgreSQL passed the source, migration and key rotation checks. The route and
access inventories and API parity passed. No live Google account was used.

Next, confirm hosted selection for an installation web client before shipping.
