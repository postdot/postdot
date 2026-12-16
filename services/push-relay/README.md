# Postdot push relay

A small Cloudflare Worker that forwards end-to-end encrypted push payloads
to FCM (Android) and APNs (iOS) for the Postdot mobile app. See
[ADR-115](../../.autonomos/decisions/ADR-115-mobile-push-relay.md) for the
full decision. This relay never sees plaintext: the Postdot server
encrypts each notification to the device key before calling the relay, and
the app decrypts on the device.

## What it accepts

- `POST /v1/installations` registers an installation Ed25519 public key
  (proof of possession signature required). Re-registering the same key is
  fine; a different key for the same installation id is refused unless it
  carries an `x-postdot-rotation-proof` signature from the stored key over
  the same registration body with a `.rotate` suffix (key rotation).
- `POST /v1/push` with `{ platform, token, ciphertext, urgency?, collapseId? }`
  forwards one ciphertext to FCM HTTP v1 or APNs. Android sends are
  high-priority data messages with the maximum FCM TTL. iOS sends carry
  `mutable-content` and an empty placeholder alert so the notification
  service extension can substitute the decrypted alert.
- `GET /health` returns `{ ok: true }`.

Every `/v1/*` request is signed by the installation (timestamp, single-use
nonce, SHA-256 of the body; Ed25519). The relay verifies the signature,
rejects replays and stale timestamps, and rate-limits per source address
(registration), per installation, and per device token (keyed by token
hash, shared across installations). Expired nonces and installations
unused for 90 days are pruned only on a schedule or after a request passes
authentication, never on an unauthenticated request. Device tokens are
not bound to any installation: the shared per-token rate limit is the
abuse brake instead (see ADR-115 section 6 for the trade-off). Request
bodies are capped at 8 KiB and ciphertext at 2800 decoded bytes, the same
cap the server adapter enforces. APNs sends carry a 28-day
`apns-expiration`. Observability and request logs stay off: bodies carry
device tokens and ciphertext, which must never be kept.

Responses: `200 { ok, provider, messageId }`, `410 invalid_token` for dead
devices (the server deletes those device rows), `409
installation_conflict`, `429 rate_limited`, `502 provider_unavailable` or
`provider_rejected`, `503 provider_not_configured`, and `401` with a
specific error naming the failed check: `malformed_signature_headers`,
`stale_timestamp`, `unknown_installation`, `invalid_signature`, or
`replay_detected`.

## What the relay sees

Per send: installation id, device token, platform, urgency, collapse id,
ciphertext and its size, timing, and the provider verdict. It does not see
the title, body or deep link, the user, or the project.

## Configuration

Worker secrets (set with `wrangler secret put`):

| Secret                     | Purpose                                                       |
| -------------------------- | ------------------------------------------------------------- |
| `FCM_PROJECT_ID`           | Firebase project id (variable, not really secret)             |
| `FCM_SERVICE_ACCOUNT_JSON` | FCM service account JSON with `firebase.messaging` permission |
| `APNS_KEY_ID`              | APNs token key id                                             |
| `APNS_TEAM_ID`             | Apple Developer team id                                       |
| `APNS_BUNDLE_ID`           | App bundle id, e.g. `app.postdot.mobile` (variable)           |
| `APNS_PRIVATE_KEY_P8`      | APNs `.p8` signing key (PEM)                                  |
| `APNS_ENVIRONMENT`         | `production` (default) or `sandbox` for development builds    |

Owner checklist: create the Firebase project, create the Apple push key,
create the D1 database (`wrangler d1 create postdot-push-relay`, put the id
in `wrangler.jsonc`), run migrations (`wrangler d1 migrations apply
postdot-push-relay`), set the secrets above, deploy, then verify
`GET /health` on the relay hostname. Installations point at the relay with
`POSTDOT_PUSH_RELAY_URL`.

## Run your own

The Worker is self-contained (no Postdot packages). Deploy it under your
own hostname, create your own Firebase project and APNs key for your own
app build, register your installation, and set `POSTDOT_PUSH_RELAY_URL`
on your server. Anyone building their own Postdot app can do the same.

## Develop

```
bun test
bun run typecheck
bun run lint
```

Provider calls (FCM token exchange, FCM send, APNs send) are mocked at the
HTTP boundary in tests. Real delivery needs the owner-provisioned Firebase
project and Apple account; until then delivery is unproven on devices.
