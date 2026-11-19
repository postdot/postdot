# API access for Postdot 0.1.0-alpha.9

Set `POSTDOT_URL` to the chosen instance origin and `POSTDOT_API_KEY` through the
agent's private secret mechanism or operator-controlled environment. Do not ask
for a key in chat, put it into command arguments or print the environment.
An authorized human creates a suitably scoped key in Studio's personal settings.
HTTPS is required off loopback. The helper refuses redirects so credentials do
not follow an unexpected endpoint. It makes one request, with a 30-second limit,
and never automatically retries a write.

Resolve `SKILL_DIR` to the installed `postdot` skill directory. Then:

```sh
python3 "$SKILL_DIR/scripts/request.py" GET /api/projects
python3 "$SKILL_DIR/scripts/request.py" GET "/api/projects/$PROJECT_ID/channels"
python3 "$SKILL_DIR/scripts/request.py" GET "/api/projects/$PROJECT_ID/channels/$CHANNEL_ID/profile"
python3 "$SKILL_DIR/scripts/request.py" GET "/api/projects/$PROJECT_ID/publishers"
```

Only use IDs returned by the selected instance. The helper accepts JSON files or
stdin for JSON writes. Exit 0 means HTTP success, not publication delivery. Exit 1
means HTTP/transport failure; exit 2 means invalid local input. For HTTP failures
it reports status and API error code without echoing arbitrary server messages.
A transport failure has unknown write outcome. stdout can contain private project
content on successful reads; inspect it privately and summarize only needed facts.

`/openapi/json` on the running instance supplies the full contract. Postdot
`0.1.0-alpha.9` serves MCP at `/mcp` (when `POSTDOT_MCP_ENABLED` is enabled, the
default) and publishes the standalone `@postdot/cli` npm package (Node.js 24+).
The published application container contains the server/maintenance executable,
not the CLI.

To use the CLI, install `@postdot/cli` (`postdot --help`, `postdot projects list
--json`) or run `bun run postdot` in an existing source checkout. Do not install
an unrelated `postdot` package or clone a whole development environment just to
perform an HTTP request. The full CLI guide is at
https://postdot.app/docs/cli-reference/.

## Identity images

Read [identity images](identity-images.md) for website, upload, image URL,
favicon and removal operations on projects, workspaces and channels (shipped in
`0.1.0-alpha.8` and included in `0.1.0-alpha.9`).
