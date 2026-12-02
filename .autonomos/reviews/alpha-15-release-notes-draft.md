# 0.1.0-alpha.15 release notes (draft)

## Breaking changes

- Removed the legacy single-provider fields (`provider`, `baseUrl`, `model`, `models`,
  `contextWindow`, `apiKey`) from `PUT /api/settings/assistant` and removed the
  `POST /api/settings/assistant/test` compatibility alias, its MCP tool
  (`test_assistant_settings`), and the legacy CLI command and flags (`postdot settings assistant
  test` and the single-provider flags on `postdot settings assistant set`) (#79). Manage provider
  connections through `/api/settings/assistant/connections` and `postdot settings assistant
  connections list|add|update|test|remove`, and update the installation toggle, default selection
  (`defaultConnectionId`, `defaultModel`), limits and memory settings through
  `PUT /api/settings/assistant` and `postdot settings assistant set`.

## Fixes

- Scoped post and publication editor loading to the requested post using the new `postId` filter
  on `GET /api/projects/:projectId/publications` (and `postdot publications list --post <id>`)
  instead of paging through every publication in the project (#88).
- Fixed offline administrator bootstrap with `--issue-api-key` on PostgreSQL by awaiting Better
  Auth's expired-key cleanup sequentially before issuing the API key inside the claim transaction,
  preventing savepoint collisions while keeping claim and key creation atomic (#102).
