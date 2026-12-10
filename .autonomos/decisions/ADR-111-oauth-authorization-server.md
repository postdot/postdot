# ADR-111: Postdot serves its own OAuth 2.1 authorization server for agents

- Status: accepted (owner, 2026-12-10)
- Scope: agent sign-in for MCP clients and the CLI, token authentication parity
  with API keys, Studio consent and Connected agents
- Provenance: SPEC-023; owner approved browser sign-in for agents with API keys
  kept as fallback
- Related decisions: [ADR-096](ADR-096-mcp-operator-surface.md),
  [ADR-102](ADR-102-token-gated-bootstrap-and-admin-api-key-capabilities.md),
  [ADR-103](ADR-103-studio-experience-principles.md)
- Related specs: [SPEC-023](../specs/SPEC-023-agent-browser-sign-in.md),
  [SPEC-012](../specs/SPEC-012-agentic-bootstrap-and-privileged-api-access.md)

## Context

Hosted MCP clients (Claude, ChatGPT web, Cursor) cannot send a copied API key;
they sign in with OAuth 2.1 against discovery metadata published at the MCP URL
(RFC 8414, RFC 9728, plus dynamic registration RFC 7591). ADR-096 deferred this
and shipped Bearer API keys only.

The natural candidate was Better Auth's OAuth provider plugin. Verification
against the installed `better-auth@1.7.30` package (the latest stable release)
shows no `oauth-provider` or `mcp` plugin: the export paths and plugin
directory do not contain it, although the published documentation describes
such a plugin. The shipped `device-authorization` plugin issues browser
session tokens, not scoped OAuth tokens, so it cannot carry Postdot's project
scope and capability ceiling.

## Decision

1. **Implement the authorization server in Postdot.** The API serves dynamic
   registration, authorization with PKCE S256, token issuance with rotating
   refresh tokens and reuse detection, revocation, and the device flow for the
   CLI. Better Auth remains the session authority for the person who consents;
   publisher OAuth (channels) is untouched.
2. **One capability model.** OAuth scopes are the API key capability names.
   A grant stores the consenting user, the chosen projects and the granted
   capabilities, and authenticates through the same guard as API keys,
   including live intersection with current project access. Consent defaults
   to the quick-start drafts ceiling.
3. **Discovery from the MCP URL.** `POST /mcp` answers 401 with
   `resource_metadata` pointing at RFC 9728 metadata for the `/mcp` resource,
   which names the issuer; RFC 8414 metadata at the issuer completes discovery.
   The issuer is the installation origin.
4. **Tokens are hashes at rest.** Access, refresh, code, device code, client
   secret and registration values are stored only as SHA-256 digests.
5. **Revisit on upgrade.** If a future stable Better Auth ships the OAuth
   provider plugin with equivalent behavior, replacing this server is a new
   decision; nothing here depends on plugin internals.

## Consequences

Postdot owns a security-critical protocol surface and must keep its tests
(discovery, PKCE, rotation, reuse, revocation, redirect validation) green.
In return, MCP clients connect from the MCP URL alone, the CLI signs in
without a copied key, and every surface (API, MCP, CLI, Studio) enforces the
same projects and capabilities for keys and grants alike.
