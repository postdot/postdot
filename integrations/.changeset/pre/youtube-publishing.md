---
'@postdot/cli': patch
---

Add `postdot media retention get|set --temporary on|off` to choose whether a video moves to the
trash after confirmed delivery, `postdot settings media get|set` for the media budget
(`--max-source-bytes`, `--no-budget`) and temporary video retention (`--video-retention-days`),
and accept `--profile youtube` in `postdot channels create`. Requires a Postdot server with
YouTube publishing.
