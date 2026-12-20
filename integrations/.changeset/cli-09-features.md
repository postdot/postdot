---
'@postdot/cli': minor
---

Add the Postdot 0.9.0 command surface since 0.8.0: campaigns and UTM link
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
