# Select a diagnostic path

## Start with Postdot's own diagnostics

An installation administrator (or an API key with
`instance:admin`) can run the built-in checks and read recent failures before
touching the host:

```sh
postdot diagnostics checks
postdot diagnostics problems
postdot diagnostics report --output postdot-diagnostics.txt
```

The same data is on Studio's Settings, Diagnostics page and at `/api/diagnostics/*`.
Checks cover the database, background work, recovery hold, media storage, SMTP,
the single sign-on provider, platform API hosts, clock and disk space; they send
no e-mail and publish nothing. The report contains no secret, address, project
name or content, so it can be attached to a report after reading it. A Studio
message "Postdot hit an error on its side (code)" has a matching entry in recent
problems. Fall back to the paths below when the API is unreachable or the
checks do not explain the symptom.

## Startup or readiness

Use the deployment's actual Compose project/directory and service `postdot`:

```sh
docker compose ps
docker compose logs --since 10m --tail 100 postdot
curl --fail --silent --show-error http://127.0.0.1:3000/health
curl --fail --silent --show-error http://127.0.0.1:3000/ready
```

Adapt origin/port. Logs can contain private data; inspect privately and redact
before showing excerpts. Readiness can succeed while `checks.recovery: held`;
that means inspection is available but delivery/mutations remain suspended.
A healthy process does not prove that HTTPS, email, OAuth or a provider works.

Check the exact image, storage permissions, free space, origin configuration and
bounded startup errors. Do not print `docker inspect` environment sections or
`docker compose config` without `--quiet`. Preserve SQLite WAL/SHM/runtime markers
after a crash. Never delete volumes, sidecars or locks to bypass a startup error.

## Refused access

401 can mean missing/expired authentication. 403 can mean owner role, key action
ceiling or project scope excludes the operation. Confirm installation/project/key
selection without displaying secrets. Interactive provider OAuth flows, account
password changes, invitation acceptance and notification/realtime session routes
require a human session. Scoped API keys can approve publications
(`publication:approve`), manage project access (`project:access_manage`), manage
workspaces (`workspace:manage`), manage own keys (`api_key:manage`) or administer
the installation (`instance:admin`, including recovery resume), subject to the
owner's live roles and an All-projects scope for `workspace:manage` and
`instance:admin`.
A 404 can also hide an inaccessible resource; do not infer it was deleted.
A 409 draft conflict requires rereading revisions, not overwriting the new version.
503 `recovery_hold` requires explicit administrator review and recovery resume
(in Studio Administration or via an All-projects `instance:admin` key), not an
automatic retry.

## Media

Inspect asset ID/status and the selected channel's active profile. Pending is not
ready; a filename is not an asset ID. Capture error codes and formats/sizes without
copying private media. Confirm server policy before hypothesizing a provider bug.
Do not bypass content inspection, disable URL restrictions or silently transcode
an upload. A missing transfer response does not prove bytes were lost.

## Publication

Inspect the existing destination's editor/lifecycle and available delivery
history in Studio. Distinguish unscheduled draft, inert review proposal, queued
work, manual completion, failure and uncertain remote effect. Check requested
instant/timezone, destination contract and publisher readiness separately.
An active connection or a 2xx scheduling response does not prove delivery.

If a provider may already have accepted the post, preserve IDs/timestamps and
inspect available remote evidence with authorized access. Do not blindly retry.
A later empty/failed read is not proof no remote effect occurred. Separate a
cached analytics read from an active provider refresh, which makes a real call.

## Designs that are not drawn

`image_design_renderer_unavailable` on looking at or exporting a design (from 0.13): the
renderer is turned off (`drawDesigns` in `postdot settings media get`, or
`POSTDOT_DESIGN_RENDERER_DIR=off`), busy, or could not start. It takes
up to about 300 MB while it draws, so check the memory limit of the container first. It has no
log of its own and starts again with the next request. `image_design_too_heavy` is about the
pictures of that design, not about the server. The image editor in Studio does not use it.

## Automation runs refused

An automation run that never spends tokens is a refusal, not a silent pass.
Read the run history first (`postdot automations runs` or MCP
`list_project_automation_runs`): refused runs appear there with their reason.
A `429` means the automations kill switch is on (`automationsPaused`) or a
token budget cap is spent (check `postdot settings assistant usage`); only an
installation administrator can resume automations or raise a cap. A `409`
means the automation itself is paused or another run is already in progress.
Do not keep re-running to test a refusal; fix the named cause first.

## Restored installation

A restored database may predate remote effects. Recovery hold deliberately pauses
work. Only an authorized installation administrator (through Studio Administration or
an All-projects `instance:admin` API key) can acknowledge and resume it.
Do not remove its marker, restore over current traffic or mark ambiguous items
published just to clear the queue. Preserve evidence and ask for the actual
recovery decision when it is outside the user's authorized task.
