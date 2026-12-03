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
  instead of paging through every publication in the project (#88, #105).
- Fixed offline administrator bootstrap with `--issue-api-key` on PostgreSQL by awaiting Better
  Auth's expired-key cleanup sequentially before issuing the API key inside the claim transaction,
  preventing savepoint collisions while keeping claim and key creation atomic (#102).
- Fixed publication loading during concurrent changes, improved YouTube upload status, and
  retained source video while publication recovery still needs it (#122, ADR-108).
- Fixed calendar hour overflow, Assistant image notices, documentation indexing and redirects
  (#107). Refined Assistant transcripts, calendar selection and post duplication (#99).
- Redacted credentials in request URLs and headers and extended the provider-neutrality guard
  (#139).

## Studio and Assistant

- The calendar quick view, full channel post page and queue have new layouts with
  platform-faithful previews (#128). Studio content also adapts to the width left beside the
  Assistant panel (#85).
- The Assistant shows live reasoning and tool progress, and the composer includes a context
  usage ring and a redesigned model picker (#84, #86).
- Personal Assistant memory adds private preferences and confirmation cards. Shared project
  guidelines give project collaborators a common brief (#83, #101, #104, ADR-106).
- Cancel an entire post, move it to recoverable trash, or restore it. The Assistant can propose
  cancel, duplicate, delete and restore actions (#92, #100, #103, ADR-107).
- Postdot has an updated two-tone mark and a link to its X account (#98).

## Publishing and engagement

- Connect a self-hosted YouTube application to upload videos with processing and recovery
  status. Administrators can set an installation-wide source media budget (#106, SPEC-020).
- Remove published copies on supported providers. Support arrived in three waves covering
  Mastodon, X, Bluesky, Discord, Telegram, LinkedIn, Facebook Pages, Instagram with Facebook
  Login and Custom HTTP. DEV articles can return to drafts
  (#119, #121, #123). The platform-action audit documents the capability boundaries (#118).
- Edit published posts and pin or unpin them where the platform supports those actions
  (#127, #131).
- View additional Mastodon, Facebook and Instagram analytics (#129). Comment reading, replies
  and first comments expand on Facebook, Instagram and DEV according to provider capability
  (#132).
- Publish native quotes on Bluesky, Mastodon 4.5+, LinkedIn and eligible X plans. Supporting
  channels also offer repost and like actions. X quote and like capabilities depend on the
  installation's configured X API access (#133, #134, #140).
- Upload checkpoints and post-publish processing now use a shared provider contract (#124).

## Maintenance

- Updated Nodemailer and the Fumadocs UI, core and OpenAPI packages. Updated cross-spawn in
  the Bun and npm workspaces, and ws in the Bun workspace. Refreshed distribution notices.
