---
'@postdot/cli': minor
---

Add `postdot assistant conversation` for shared Assistant conversations: `list`, `get`, `history`, `status`, `search`, `create`, `send`, `update`, `lifecycle`, `stop`, `decide`, `mentions`, `inbox`, `read-all` and `delete`. Every command drives the shared HTTP contract, so results honour the same scope, capability and Labs gates as Studio, and destructive commands require `--confirm`. The API key capability list now also accepts `conversation:write`, `conversation:manage` and `conversation:approve`.
