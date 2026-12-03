---
'@postdot/cli': patch
---

Add `postdot assistant memory list|add|edit|remove|export|clear|enable|disable` to manage the
preferences the Assistant remembers for you, `postdot settings assistant set --memory on|off`
with the four memory limits, `postdot settings assistant memory counts|erase` for administrators,
and the `memory:read` and `memory:write` API key actions. Requires a Postdot 0.1.0-alpha.15
server.

Add `postdot assistant memory status` to inspect the personal and installation switches.
