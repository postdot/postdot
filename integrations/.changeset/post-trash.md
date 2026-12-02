---
'@postdot/cli': patch
---

Add `postdot posts delete`, `posts restore`, `posts purge --confirm` and `posts trash` to move a
post to the trash, bring it back, delete it permanently and list the trash. Add `postdot projects
policy get|set --editors-remove-published on|off` and `postdot settings trash get|set
--post-retention-days <days>`, and the `publication:delete` API key action. Requires a Postdot
0.1.0-alpha.15 server.
