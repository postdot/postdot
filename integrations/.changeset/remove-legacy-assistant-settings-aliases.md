---
'@postdot/cli': patch
---

Remove the legacy single-provider flags (`--provider`, `--server-url`, `--model`, `--models`,
`--context-window`, `--default-context-window`, `--api-key-file`, `--api-key-stdin`,
`--remove-api-key`) from `postdot settings assistant set` and remove `postdot settings assistant
test`. Manage provider connections with `postdot settings assistant connections
list|add|update|test|remove`. Add `--post <id>` to `postdot publications list`. Requires a Postdot
0.1.0-alpha.15 server.
