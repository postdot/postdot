---
'@postdot/cli': patch
---

Add `postdot publications remove-remote --publication <id> [--expected-external-id <id>] --confirm`
to delete a published Mastodon, X or Bluesky post on its platform, and the
`publication:remove_remote` API key action. Requires a Postdot 0.1.0-alpha.15 server.
