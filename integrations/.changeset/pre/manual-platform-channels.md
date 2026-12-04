---
'@postdot/cli': minor
---

Publish a platform channel by hand: `channels create --profile x --execution-mode manual` keeps
the platform's limits, thread messages and preview while you post yourself and mark it published.
`channels upgrade-profile --profile <platform>` gives an existing channel published by hand with
generic rules the platform's profile; its drafts keep their text as the first message. Both need
a Postdot server that includes these channels.
