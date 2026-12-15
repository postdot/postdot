---
"@postdot/cli": minor
---

Add a Nostr publishing channel. Connect a Nostr identity with its `nsec1...` or 64 character hex private key and one to ten `wss://` relays from Studio, the HTTP API, MCP, or the new `publishers connect-nostr` CLI command, and publish signed `kind: 1` text notes to every configured relay. A relay whose host resolves into a private or loopback network is refused, and a retried publication reproduces the same note id, so a relay that already stored it answers a duplicate instead of storing a second note.
