---
'@postdot/cli': patch
---

`postdot settings assistant` and `postdot settings assistant connections` accept `"images": true`
on a model in `--models` for an OpenAI-compatible server whose model reads images, and mark such
models with `[images]` when listing connections. Requires a Postdot 0.1.0-alpha.14 server.
