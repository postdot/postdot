---
"@postdot/cli": patch
---

Choose the channel profile preset with `--preset` in `channels create` and
`channels upgrade-profile`. The preset used to share the name of the global `--profile`
option that selects a saved connection profile, so the value was read as a profile name
and the command stopped with `profile_not_found`.
