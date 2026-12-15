---
'@postdot/cli': minor
---

Add `publishers connect-nostr` so a Nostr identity, given as an `nsec1...` or 64 character hex private key, and one to ten `wss://` relays can connect a channel from the CLI. A relay whose host resolves into a private or loopback network is refused.
