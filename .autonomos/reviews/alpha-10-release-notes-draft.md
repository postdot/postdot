<!-- cspell:ignore fflate shuding joshwooding xmqj mrhx -->

# 0.1.0-alpha.10 release notes (draft)

Kept up to date as work lands on `milestone/alpha-10`. At release, move the final text into
`apps/docs/content/docs/(self-hosting)/(deployment)/releases.mdx`.

## Sign-in and security (SPEC-015)

- Two-factor authentication with an authenticator app: QR code or setup key, 10 backup codes
  shown once, "trust this device for 30 days". Personal settings, Security card.
- Administrators can require two-factor for everyone (System, "Sign-in security"; API
  `/api/settings/security`, MCP, `postdot settings security`). It applies to accounts with a
  Postdot password; accounts from the identity provider rely on it. API keys are unaffected.
- Offline recovery: `account reset-two-factor --email …` in the stopped container, with a
  pre-change backup and an audit entry.
- Passkeys: add, rename and remove in Personal settings; "Sign in with a passkey". Bound to
  the Studio domain (`POSTDOT_WEB_ORIGIN`), which must be served over HTTPS.
- Single sign-on with one OpenID Connect provider, configured at runtime in Studio (System),
  the API (`/api/settings/single-sign-on`), MCP and `postdot settings single-sign-on`.
  `POSTDOT_OIDC_*` variables seed it. Accounts link by provider-verified email; people
  without an account need an invitation unless automatic accounts are turned on.
- Upgrade note: migrations 0006 to 0011 add the two-factor, security settings, passkey,
  single sign-on and installation problem tables, and the paused webhook notification kind. No action needed.

## Webhooks (SPEC-014)

- Project webhooks: signed events (HMAC SHA-256, same headers as custom HTTP channels),
  delivered in order, retried for 3 days, then paused with a notification to project owners.
  Studio (Project settings), API, MCP and `postdot webhooks`.
- New `publication.due` event when a manual publication reaches its time, for tools that
  post manual publications and record the URL.
- New API key capability `webhook:manage`.
- Paused webhooks have their own notification ("Paused webhooks" in notification settings),
  name the webhook's host, link to its settings and are also sent by e-mail to project
  owners whose e-mail alerts follow failures.
- Manual tests and redeliveries no longer restart the automatic 3-day retry window; the
  delivery log marks them "Manual".
- n8n: a Postdot Trigger node creates the project webhook when the workflow is activated,
  checks each event's signature and removes the webhook when the workflow stops
  (`@postdot/n8n-nodes-postdot`, next npm release).

## Diagnostics (SPEC-016)

- Installation, Diagnostics (administrators): on-demand checks of the database, background
  work, media storage, e-mail server, single sign-on provider, platform API hosts, clock and
  disk space; the failures of the last 14 days with links; a text report to share, with no
  secret, address, project name or content. Also `GET/POST /api/diagnostics/*`, MCP and
  `postdot diagnostics`.
- Error messages say what happened: "check your connection" only when Postdot cannot be
  reached; otherwise the server's reason and code, and for unexpected server errors a
  pointer to Diagnostics, where they are now recorded.
- Optional OpenTelemetry export with the standard `OTEL_*` variables: a span per request
  (named after the route), per publication, webhook and e-mail delivery, and per platform
  call, plus the API's logs and recorded problems with their trace. No headers, query
  strings, bodies or credentials are sent, and platforms never receive a `traceparent`.
  Off by default, with no cost when off. Diagnostics shows whether export is on and where.

## Studio

- Thread replies and channel options sit in the post card (GH #50).
- Channels whose shipped rules have a newer version say so and offer the update (GH #48;
  API and MCP `upgrade_channel_profile`).
- A post created by the API or an agent reads "Not applied yet" with an "Apply" action
  instead of "Changes pending" (ISSUE-217).
- Closed channel option menus show the option label (Mastodon visibility and others); DEV
  options are named in each language.
- Analytics keep the period selector when a period has no data.
- On phones, the media library search field has its own row.
- Undo after inserting an emoji removes only the emoji.
- A manual publication can be marked published before its scheduled time, for when you
  posted it early (Studio, API, MCP and `postdot publications publish`).

## Fixes

- Channel lists no longer carry each channel's full profile configuration.

## Documentation

- New guides: Webhooks, Sign-in and security, Diagnostics, Traces and logs (OpenTelemetry). Reverse proxy, deployment configuration,
  CLI reference, authentication reference, README, FAQ and comparisons updated.

## Dependencies

- Updated React to 19.3.1, Base UI to 1.9.0, TanStack Router to 1.170.46, Tiptap to
  3.35.1, Better Auth and its plugins to 1.7.28, Nodemailer to 10.6.1, and the
  Earendil assistant packages to 1.7.0. Updated Fumadocs, Uppy, Vite, and other
  workspace dependencies. Entities 9 and JSON Schema Typed 9 kept
  the interfaces this release uses. Marked stays on 17, the version Tiptap's Markdown support uses. Elysia stays on its working experimental
  version because the release candidate removes the request hook used by the API.
- Updated the n8n development toolchain to Node CLI 0.58.8 and Workflow 2.49.6.
  The npm workspace's overrides resolve audit findings in `glob`, `qs`,
  `stream-json`, and `uuid`. Regenerated the installed production notices.
- GitHub returned zero open Dependabot alerts. Bun lockfile updates resolved
  findings for the MCP SDK, Next.js, Nodemailer, and other transitive packages.

### Alpha audit exceptions

| Package     | Severity and advisories                                                                                                   | Dependency path and reason                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fflate`    | Moderate (GHSA-px8p-9vwx-vf98)                                                                                            | Docs build → `satori` → `fflate@0.7.3` (also via `@shuding/opentype.js`). The current Satori release pins this version. Docs build inputs are local repository assets.                                                                                                                                                                                                                                                                                                                                          |
| `glob`      | Moderate (GHSA-3g3m-2fjr-6pw4)                                                                                            | Storybook → `@joshwooding/vite-plugin-react-docgen-typescript` → Glob 13. The parent still requires major 13. This path is for local component development.                                                                                                                                                                                                                                                                                                                                                     |
| `minimatch` | Moderate (GHSA-g3hv-75wg-m249)                                                                                            | Storybook → `@joshwooding/vite-plugin-react-docgen-typescript` → Glob 13 → Minimatch 10. The fixed version requires a new major outside Glob's supported range. This path is for local component development.                                                                                                                                                                                                                                                                                                   |
| `js-yaml`   | Moderate (GHSA-mh29-5h37-fv8m, GHSA-h67p-54hq-rp68), high (GHSA-52cp-r559-cp3m, GHSA-5p4m-2wfm-xmqj, GHSA-2883-xcg3-v3hh) | `@autonomos/cli` → `@autonomos/core` → `js-yaml@4.1.0`. Autonomos pins this version and parses local project records.                                                                                                                                                                                                                                                                                                                                                                                           |
| `zod`       | High (GHSA-mrhx-c7xc-m3w5)                                                                                                | Production paths: the Bluesky client (`@atproto/*`), Better Auth and its plugins, the MCP SDK and the OpenAI client used by the assistant still use Zod 3 or a Zod 4 below 4.6.6; also `@autonomos/core` and the n8n development workspace. The fix needs Zod 4.6.6, which these callers do not allow yet. Accepted for the alpha. The API has no global request body limit yet (ISSUE-229), so this matters more than for most advisories. Must be resolved or re-assessed before the first release candidate. |
