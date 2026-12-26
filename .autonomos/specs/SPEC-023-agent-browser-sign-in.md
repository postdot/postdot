# SPEC-023 Agent browser sign-in (OAuth 2.1 for MCP clients and the CLI)

Status: accepted by the owner (2026-12-10). Implementation in three stacked pull
requests: authorization server, Studio consent surfaces, CLI sign-in. Owner: Auth.
Builds on ADR-096 (MCP endpoint), ADR-102 (API key capabilities), ADR-103 (Studio
experience principles), SPEC-015 (sign-in options), and SPEC-012 (machine access).
Amends ADR-096 point 2, which deferred OAuth for hosted connectors.

## Problem

Agents connect to a self-hosted Postdot installation today by copying an API key:
Studio mints a quick-start key, the person pastes a prompt that carries the key,
and the agent stores it as a Bearer header. That works for clients that can send
headers (the CLI, Claude Code, Codex), but it excludes hosted MCP clients that
connect from the vendor's network and can only sign in with OAuth: Claude, the
ChatGPT web app, Cursor and similar connectors. The MCP guide already tells
ChatGPT web users to use the desktop app instead. A person also has to handle a
long-lived secret by hand for every agent, and each installation looks to such
clients like an untrusted endpoint with no sign-in story.

The owner approved the alternative: an agent signs in through the browser, the
person approves named projects and actions on a calm consent screen, and the
client receives short-lived tokens it refreshes on its own. API keys stay
supported unchanged.

## What exists today

| Area            | Current state                                                                                                                                                                                                                                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MCP endpoint    | `POST /mcp` (ADR-096): stateless Streamable HTTP, Bearer API key only, 401 with a bare `WWW-Authenticate: Bearer`. Tool calls dispatch in-process as ordinary API requests, so capabilities, project scope and audit attribution come from the one HTTP path.                                |
| API keys        | User-owned Better Auth keys (`postdot_pat_` prefix, 180 day default). Each key carries a project scope (`all` or a list in its metadata) and an action ceiling from the 30 capabilities in `postdotApiKeyCapabilities`. Live project access of the owner always intersects the stored scope. |
| Quick-start key | Studio mints a key for a named agent with the drafts-only ceiling (`project:read`, `publication:manage`), expires unused keys in 7 days, and extends them on first use. Adding publication is one switch (`publication:dispatch`).                                                           |
| Sign-in         | Better Auth 1.7.30: email and password, passkeys, two-factor, one optional OIDC provider (SPEC-015). Sessions are cookies on the installation origin.                                                                                                                                        |
| CLI credentials | Profiles in `config.json`; tokens in `credentials.json` (directory 0700, file 0600, atomic writes). `postdot auth login` verifies a pasted key and saves it. No refresh concept exists.                                                                                                      |
| Onboarding      | The "Connect your agent" dialog (3 steps) mints the quick-start key and writes a setup prompt around it, with the key masked until the person shows it.                                                                                                                                      |

## Verification finding: Better Auth has no OAuth provider plugin in 1.7.30

The brief asked for Better Auth's OAuth provider or MCP plugin if already in the
stack. It is not. The installed `better-auth@1.7.30` package exports
`device-authorization` (which issues session tokens, not scoped OAuth tokens)
but has no `oauth-provider` or `mcp` plugin: neither export path exists in the
package manifest or the plugin directory. The published documentation describes
an OAuth Provider plugin that the 1.7.30 package does not ship. Upgrading the
auth core to a 1.8 beta for this feature is out of proportion, and the generic
plugin could not express Postdot's per-project consent or capability ceiling
without the same bridging work.

Decision (ADR-111): Postdot implements the OAuth 2.1 authorization server itself
in the API, reuses Better Auth sessions for the resource owner, and maps scopes
onto the existing API key capability model. The MCP surface, the CLI and Studio
all consume the same grants.

## Decision

### 1. Issuer and discovery

The issuer is the installation origin (the configured public address, the same
origin Studio is served from). From the MCP URL alone, a client discovers
everything (RFC 8414 and RFC 9728, as MCP authorization requires):

- `GET /.well-known/oauth-protected-resource/mcp` returns the protected
  resource metadata for `POST /mcp`: the resource URL, the issuer, the
  supported scopes, and `Bearer` as the only token method.
- An unauthenticated `POST /mcp` returns 401 with
  `WWW-Authenticate: Bearer resource_metadata="<issuer>/.well-known/oauth-protected-resource/mcp"`.
- `GET /.well-known/oauth-authorization-server` returns the authorization
  server metadata: endpoints, `code` response type, S256 as the only PKCE
  method, public clients with `none` authentication, the device authorization
  endpoint, revocation endpoint, and `offline_access` plus the capability
  scopes below.

### 2. Endpoints

All protocol endpoints live at the origin root, outside the publisher OAuth
callbacks under `/api/oauth/<provider>/`:

| Endpoint                  | Purpose                                                                   |
| ------------------------- | ------------------------------------------------------------------------- |
| `POST /oauth/register`    | Dynamic client registration (RFC 7591) for MCP clients.                   |
| `GET /oauth/authorize`    | Validates the request, then sends the browser to the Studio consent page. |
| `POST /oauth/token`       | `authorization_code`, `refresh_token` and device code grants.             |
| `POST /oauth/revoke`      | Revokes an access or refresh token and its grant (RFC 7009).              |
| `POST /oauth/device/code` | Starts the device authorization flow (RFC 8628) for the CLI.              |

Consent and device approval are session-authenticated Studio APIs under
`/api/oauth/…` (details in section 4). The authorize endpoint never redirects
to an unvalidated `redirect_uri`: an unknown client or redirect URI fails
closed with a plain error response. Once the redirect URI is validated, errors
return to it in the standard way.

### 3. Clients, codes and tokens

- **Registration.** A client registers a name, redirect URIs, grant and
  response types. Redirect URIs must be HTTPS, except HTTP loopback addresses
  (127.0.0.1, localhost, ::1) for native clients. Registration returns a
  `client_id`; confidential clients may request a secret, which is stored
  hashed and returned once. Public clients authenticate with `none` and rely
  on PKCE, which is how MCP native clients register. A registration access
  token lets the client read or delete its registration.
- **Authorization codes.** Single use, 10 minute expiry, bound to the client,
  the redirect URI, the PKCE challenge and the consenting user. Only the
  SHA-256 hash of the code is stored.
- **Access tokens.** Opaque (`postdot_oat_…`), 1 hour lifetime, stored hashed.
  They authenticate exactly like API keys (section 5).
- **Refresh tokens.** Opaque (`postdot_ort_…`), 30 day lifetime, stored
  hashed, **rotating**: every use mints a new pair and retires the presented
  token. Presenting a retired refresh token revokes the whole token family
  (reuse detection for token theft) and is recorded.
- **Revocation.** Revoking any token of a grant revokes the grant: all its
  access and refresh tokens stop working at the next call.

### 4. Consent (Studio)

`GET /oauth/authorize` requires PKCE `S256`, `response_type=code`, a known
client and an exact redirect URI match (loopback redirect URIs may vary the
port, per RFC 8252). It stores a pending request and redirects the browser to
the Studio consent page (`/oauth/consent`). A person with no session goes
through sign-in first and returns to the consent page after.

The consent page is calm and names consequences in Studio vocabulary
(ADR-103, DESIGN.md): the client name, what it may do in plain words, and a
project picker. Rules:

- Capabilities default to the quick-start drafts ceiling
  (`project:read`, `publication:manage`). The page shows what the client
  **requested**; the grant never exceeds the ceiling plus one explicit switch,
  "let it publish for you" (`publication:dispatch`), matching the quick-start
  dialog. A client that requests more (for example `instance:admin`) simply
  receives less; the granted scopes are returned in the token response.
  Two later corrections: a client that requests `publication:dispatch` still
  receives it only from the switch, and `media:manage` is granted to a client
  that requests it by name, without being advertised (SPEC-031).
- Projects start unselected; approving requires at least one project the
  person can access. Approve redirects to the client with a code and the
  original `state`; deny redirects with `access_denied`, or shows a plain
  message when the client supplied no redirect target. There is no approve
  control for an already-used or expired request.

The device page (`/oauth/device`) follows the same shape for the CLI: the
person enters the user code the CLI shows, reviews the same project picker and
ceiling, then approves or denies.

OAuth scope strings are the capability names themselves (`project:read`,
`publication:manage`, `publication:dispatch`, and so on) plus `offline_access`
for refresh tokens. A request with no scope defaults to the drafts ceiling.

### 5. How a token authenticates (parity with API keys)

An OAuth access token resolves to the same authentication shape as a user API
key: the grant owner, the granted project list, and the granted capabilities as
a Better Auth permissions record. The existing request guard then applies the
identical rules: capability ceiling per route, project scope, and live
intersection with the owner's current project access. Losing a project,
removal from the installation, or a role change therefore narrows live access
for tokens exactly as it does for keys; deleting the user cascades grants and
tokens away. MCP dispatch forwards the same Bearer token into the ordinary API
path, so API, MCP and CLI cannot drift. The MCP `tools/list` hides tools the
grant cannot use, as it does for keys.

Usage is recorded per grant (last used time and client, throttled like API key
usage) so Studio, MCP and the CLI show the same facts.

### 6. Connected agents in Studio

Settings, API keys gains a **Connected agents** section next to the keys. Each
row names the client, the granted projects and capabilities in plain words, and
the last use time and client. Revoking a row revokes the grant at once. The
list is session-only; an API key or OAuth token cannot enumerate or revoke
grants.

### 7. CLI sign-in

`postdot login` runs the device authorization flow (RFC 8628):

1. Discover the authorization server metadata from the profile origin and read
   the device endpoint from it (falling back to `/oauth/device/code`).
2. Request a device code as the built-in public CLI client (`postdot-cli`),
   print the verification URL and user code, and open the browser when one is
   available (failure to open never blocks the printed URL).
3. Poll the token endpoint at the server interval until the person approves
   (tokens stored), denies, or the code expires.
4. Store the access token, refresh token and expiry in the existing credential
   file (0600, directory 0700). Later calls use the access token and refresh
   it when expired, rotating and persisting the new pair.

`postdot logout` revokes the grant at the revocation endpoint while the tokens
are valid, then clears the stored credential. `postdot auth login` (paste a
key) stays as the fallback. Profiles, `POSTDOT_API_KEY` and key-based login are
unchanged.

### 8. Onboarding

The "Connect your agent" dialog offers **Sign in with Postdot** as the first
path for clients that support OAuth: it shows the installation MCP URL and the
short instruction for the picked client, with no secret to copy. The existing
key prompt stays below it as the fallback for clients that send headers. The
docs (MCP guide, Connect your agent, CLI reference, authentication reference)
present browser sign-in first and the API key second.

### 9. Security requirements

- PKCE is required with S256 only, for the authorization code grant, for every
  client including confidential ones.
- Redirect URIs match exactly (loopback port aside); HTTP is allowed only on
  loopback; fragments are refused. `state` is stored with the pending request
  and echoed unchanged.
- Codes and tokens are stored as SHA-256 hashes; client secrets and
  registration tokens likewise. No token value appears in logs, error messages
  or audit records.
- Refresh tokens rotate on every use; reuse of a retired token revokes the
  token family. Access tokens live 1 hour; refresh tokens 30 days; codes
  10 minutes; device codes 10 minutes.
- Registration, token and device-code requests are rate limited per client
  address. Pending authorization and device requests expire and are single
  use; approving twice or after expiry fails closed.
- The issuer and every discovery document come from server configuration,
  never from the request Host header.
- A pending authorization request is bound to the browser that started it
  with a signed httpOnly cookie. Only that browser may read or decide the
  request, so a request id learned elsewhere cannot be approved by another
  signed-in account. Dynamically registered clients are shown as unverified
  on the consent screen, with the redirect host, and reserved names (the
  built-in CLI client and well-known brands) cannot be registered.
- Tokens are issued for one RFC 8707 resource: the MCP endpoint by default,
  or the whole API when the client explicitly requests the issuer origin.
  The built-in CLI client names no resource and receives the whole API.
  An MCP-scoped token authenticates MCP dispatch only, never direct REST
  calls. Foreign resources are refused at authorize and token time, and the
  authorization response carries `iss` (RFC 9207).
- Capabilities are bounded by the consenting user's project role: reading
  needs any role, actions beyond reading need editor on every selected
  project. A viewer therefore cannot consent to publishing. The same bound
  applies when a signed-in person creates an API key for explicit projects.
  Keys scoped to all projects keep relying on live intersection at call
  time, because their future project set cannot be role-checked up front.
- Expired authorization requests, codes, device requests and tokens, plus
  abandoned clients, are swept periodically. Authorization, registration,
  token, revocation and device requests are rate limited, and one user may
  hold at most five active grants per client.
- Revocation requires client identification, refuses tokens issued to
  another client, and revokes only the presented token's family.
- Grants are scoped to the consenting user. Revoking the user (removal),
  deleting the grant, or revoking a token ends access. A token never outlives
  the owner's live project access (section 5).
- The token endpoint answers with `Cache-Control: no-store` and requires
  `application/x-www-form-urlencoded` bodies, per OAuth 2.1.

## Acceptance

1. An MCP client test discovers the protected resource and authorization server
   metadata from the `/mcp` URL alone, registers dynamically, completes the
   authorization code flow with PKCE against a running API (consent approved
   through the session API), calls an MCP tool with the access token, refreshes
   (rotation), proves refresh reuse revokes the family, and proves revocation
   ends access.
2. A device flow test covers request, pending polling errors, approval through
   the session API, token issuance, and denial.
3. Negative tests cover: unknown redirect URI, plain (non-S256) PKCE, code
   replay, wrong verifier, expired code, unregistered scope escalation beyond
   the ceiling, and a token for a project the owner lost access to.
4. A browser (Playwright) scenario signs in, approves a consent request for a
   chosen project, and lands back at the client with a code. Screenshots at
   1440 and 390 px, light and dark, English and French, are kept as review
   evidence.
5. CLI tests cover login polling and storage permissions hooks, refresh
   persistence, and logout revocation against a stub server.
6. `bun run verify:changed` passes for each pull request; CI is green before
   the next stacked pull request opens.

## Out of scope

- OpenID Connect sign-in for agents (no `id_token`, no userinfo endpoint).
  MCP clients need OAuth tokens, not identity claims.
- Editing a grant's projects or capabilities after consent. Reconnect (a new
  consent) replaces it, as with quick-start keys.
- Letting OAuth tokens manage API keys, members or installation settings:
  session-only administration stays session-only, and the consent ceiling
  excludes `instance:admin` and `api_key:manage` by construction.
- A Better Auth plugin upgrade. If a future Better Auth release ships the
  OAuth provider plugin, migration is a separate decision (ADR-111).
