# SPEC-015 Sign-in options for self-hosting

Status: proposed (2026-11-19), for owner review. Owner: Auth. Source: ISSUE-212.
Tasks: none yet.

## Problem

Sign-in is an e-mail address and a password. An instance exposed on the internet relies on
passwords alone. Self-hosters of comparable tools ask for two-factor authentication, passkeys
and single sign-on against their own identity provider.

Constraints that shape the answer:

- Each instance is run by its owner. Options must work without a third-party account or
  service; nothing phones home.
- Public signup is closed after bootstrap; people join by invitation (SPEC-012).
- API keys (CLI, MCP, n8n, agents) are a separate path and must keep working unchanged.
- Recovery must be possible offline by the operator, since there is no vendor support desk.

Better Auth 1.7 (already in use) ships `two-factor` and `generic-oauth` plugins; passkeys come
from `@better-auth/passkey`. No custom cryptography is needed.

## Decision

Three steps, each shippable on its own, in this order.

### 1. Two-factor authentication (TOTP) with backup codes

- Any person can turn it on in Personal settings: scan a QR code (or copy the key) in any
  authenticator app, confirm a code, save 10 single-use backup codes shown once.
- Sign-in asks for a code after the password; a backup code works instead; "trust this
  device for 30 days" is offered.
- Turning it off asks for a current code or the password.
- An instance administrator can require it for everyone (Instance settings). People without
  it are asked to set it up at their next sign-in before reaching Studio.
- Operator recovery: `postdot account reset-two-factor --email …` (offline, like the existing
  password recovery command), recorded in the audit journal.

### 2. Passkeys

- A person adds passkeys (device biometrics, security keys) in Personal settings, names them,
  and removes them.
- The sign-in page offers "Sign in with a passkey" next to the password form. A passkey
  counts as two factors, so no TOTP code is asked after it.
- The relying party is the instance's own origin (`BETTER_AUTH_URL`); changing the domain
  invalidates passkeys, which the docs state plainly.

### 3. Single sign-on with the operator's identity provider (OIDC)

- One provider per instance, configured by the operator in environment variables
  (issuer URL, client ID, client secret, button label), because it is part of how the
  instance is deployed, like SMTP. Tested against Authentik, Keycloak, Pocket ID and
  Authelia.
- The sign-in page shows "Sign in with {label}".
- Linking: a sign-in through the provider is matched to an existing Postdot account by
  verified e-mail address. A person without an account is refused unless they hold a
  pending invitation, which the sign-in then accepts. Automatic account creation for any
  provider user is an explicit opt-in setting (`POSTDOT_OIDC_AUTO_PROVISION`), off by default.
- Optional: `POSTDOT_OIDC_ONLY=true` hides the password form for everyone except the
  offline recovery path, for teams that manage access only in their provider.

### What does not change

API keys, their capabilities and the bootstrap token flow. Social logins (Google, GitHub...)
stay out of scope.

## Surfaces

Studio (sign-in, Personal settings "Security", Instance settings policy), the auth API
routes Better Auth provides (documented in OpenAPI), the offline CLI recovery command, and a
docs page "Sign-in and security" with provider recipes for the four tested providers.

## Open questions for the owner

1. Should an administrator be able to require two-factor for the whole instance (proposed),
   or is per-person opt-in enough for now?
2. OIDC configured by environment variables (proposed, like SMTP), or in Studio's Instance
   settings like provider applications?
3. With OIDC on, keep refusing people who have no account and no invitation (proposed), or
   create their account automatically?
