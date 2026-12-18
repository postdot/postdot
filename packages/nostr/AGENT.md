# Nostr Package Guidance

This package owns Nostr protocol knowledge for a `kind: 1` text note: NIP-19
key encoding, the NIP-01 event id and BIP-340 Schnorr signature, the NIP-20
relay acknowledgement, and the outcome classification a relay answer implies.

- Keep the package independent from Elysia, the database, Better Auth, Postdot
  persistence and the web application.
- **The private key is the identity.** Accept `nsec1…` or its 64-character hex
  form, derive the hex public key and `npub1…` once at the boundary, and never
  store, log, echo or return the private key. Every message this package emits
  passes through `redactNostrSecrets` first.
- Use audited pure-JS crypto only: `@noble/curves` for Schnorr over secp256k1,
  `@noble/hashes` for SHA-256, `@scure/base` for bech32. No native binding, no
  hand-written elliptic-curve arithmetic.
- Relays are configured per connection, one to ten addresses, and never live
  inside a secret. `normalizeNostrRelayUrl` owns the destination rule because
  a socket bypasses the outbound fetcher that governs provider HTTP traffic:
  a public `wss://` relay, or a loopback relay for development, and never a
  private network, link-local or mDNS address.
- Sign once and fan out. A note counts as published when at least one relay
  answers `["OK", id, true, …]`; a `duplicate:` acknowledgement means the relay
  already holds that exact event, so it is a success too. Only when every relay
  refuses the note permanently is the failure permanent.
- Test against a real local relay (`Bun.serve({ websocket })`), never a public
  one, and verify every produced signature with `schnorr.verify`.
