# SPEC-015 Sign-in options for self-hosting

Status: accepted (owner, 2026-11-19); steps 1 to 3 shipped in 0.1.0-alpha.10 (AUTH-700, AUTH-701, AUTH-702, DOCS-703); optional identity-provider-only mode and live provider trials remain open in ISSUE-219. Owner: Auth. Source: ISSUE-212.
Tasks: AUTH-700 (two-factor), AUTH-701 (passkeys), AUTH-702 (OIDC), DOCS-703. Section 4 (phone app) is part of MOBILE-013.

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
- An instance administrator can require it for everyone (Instance settings, off by
  default). When nothing is required, two-factor stays optional for each person. People
  without it are asked to set it up at their next sign-in before reaching Studio.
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

- One provider per instance (issuer URL, client ID, client secret, button label), configured
  while the instance runs, with no redeploy: in Studio's Instance settings, and through the
  API, MCP and CLI for scripted setup right after deployment. The client secret is stored
  encrypted in the database, like provider application secrets, and never returned.
- Environment variables (`POSTDOT_OIDC_*`) remain possible and follow the SMTP precedent:
  they provide the initial settings, Studio says the current settings come from the
  deployment, and saving in Studio replaces them. One source of truth at a time, no conflict.
- Tested against Authentik, Keycloak, Pocket ID and Authelia.
- The sign-in page shows "Sign in with {label}".
- Linking: a sign-in through the provider is matched to an existing Postdot account by
  verified e-mail address. A person without an account is refused unless they hold a
  pending invitation, which the sign-in then accepts. Automatic account creation for any
  provider user is an explicit opt-in setting, off by default.
- Optional: an "identity provider only" setting hides the password form for everyone except the
  offline recovery path, for teams that manage access only in their provider.

### 4. The phone app (2026-12-26)

- The app signs in with a passkey or the identity provider through the phone's browser. An app
  may use a passkey itself only when the passkey's address vouches for that app: iOS reads the
  addresses from a list fixed when the app is built, and Android asks each address for a public
  Digital Asset Links file. Nobody can list the addresses people install Postdot on, and many are
  private. A browser has neither limit, and the identity provider needs one anyway.
- The app keeps a random secret and opens `{Studio}/app-sign-in` with its SHA-256 digest. After
  signing in, the person presses a button that names the account. Studio then opens
  `postdot://signed-in` with a code. `POST /api/auth/app-sign-in/finish` trades the code and the
  secret for a session.
- The code works once, for two minutes, and only with the secret (PKCE): another app that claims
  the `postdot:` scheme gets nothing. A wrong secret burns the code. The button keeps a web page
  from approving on its own. An administrator acting as somebody else cannot approve.
- The phone gets its own session: signing out of the browser or of the app leaves the other.
- Adding a passkey opens `{Studio}/app-passkey`, for the same reason and because the server takes
  a new passkey only from somebody who signed in during the last day. The app lists, renames and
  removes passkeys, and asks for the password reset email, without the browser.
- `GET /api/instance/status` gives `studioUrl`. An app that does not find it, on an older server,
  offers the password and the API key as before.

### 5. Coming in from the phone (2026-12-26)

- An invitation link opens Studio, at an address the app cannot claim (section 4). Studio's page
  of an invitation therefore has a button on Android, "Continue in the app", that opens
  `postdot://invite` with the server and the invitation. The link also works pasted where the app
  asks for a server, shared to the app, or pasted in Workspace, "Accept invitation".
- Any page can open `postdot://invite`. Signed out, the app fills the server in and waits: the
  person sees the address before they type a password. Signed in, nothing is accepted without a
  button that stands under the server and the account.
- An invitation is accepted by a session, never by an API key. It is kept in memory only.
- On a server without an account, the app offers the first one through
  `POST /api/instance/bootstrap`, with the bootstrap token when the server asks for it. The
  installer's link (`/setup#token=`) can be pasted. Studio does not hand that token to the app:
  another app that claims the `postdot:` scheme could take the installation.
- Somebody who comes in and sees no project makes the first one when they run a workspace.
  Otherwise the app says to ask an administrator.

### What does not change

API keys, their capabilities and the bootstrap token flow. Social logins (Google, GitHub...)
stay out of scope.

## Surfaces

Studio (sign-in, Personal settings "Security", Instance settings policy), the auth API
routes Better Auth provides (documented in OpenAPI), the offline CLI recovery command, and a
docs page "Sign-in and security" with provider recipes for the four tested providers.

## Owner decisions (2026-11-19)

1. An administrator can require two-factor for everyone; without that policy it stays optional.
2. OIDC is configured at runtime in Studio, with the same settings available through the API,
   MCP and CLI; environment variables are accepted as initial settings, as for SMTP. The owner
   chose Studio over environment variables after Postiz made settings a redeploy chore.
3. A person with no account and no invitation is refused; automatic creation is opt-in.
