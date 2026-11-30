---
'@postdot/cli': patch
---

Add `postdot posts cancel --post <id>` to cancel every scheduled channel of a post in one step
(`--expected-publications` refuses when the scheduled set changed), and `postdot posts duplicate
--post <id>` to start a new draft post from a cancelled or published one. Requires a Postdot
0.1.0-alpha.15 server.
