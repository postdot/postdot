# Persistent operation and recovery

The bundled Compose service is named `postdot`. The application is Postdot;
existing environment variables and maintenance commands retain `POSTDOT_*` and
`postdot.js`. Preserve the Compose project name and deployment directory: changing
them can select a different named volume. The volume stores `/data/postdot.sqlite`
and `/data/media`. `docker compose down --volumes` deletes data.

## Backup

Use a unique output name for each backup; the following is an example, not a
periodic job or permission to overwrite an existing backup:

```sh
docker compose exec postdot mkdir -p /data/backups
docker compose exec postdot bun /app/postdot.js backup --media --output /data/backups/pre-update.bundle
umask 077
mkdir -p backups
docker compose cp postdot:/data/backups/pre-update.bundle ./backups/
```

Move the copied bundle to the chosen independent storage and protect its access.
The bundle contains private data and encrypted credential records. It does not
contain deployment secrets or configuration. Preserve those separately, especially
`POSTDOT_PUBLISHER_ENCRYPTION_KEY` and its identifier. A database copy cannot
reconstruct a missing key. Copying the live SQLite main file alone is not a backup.

## Restore only when requested

Restore replaces data and requires quiescence. Stop the application, preserve
pre-restore material and use a compatible image/configuration. Do not restore over
live traffic as an investigative shortcut. The example assumes the intended bundle
is already at the named path and the user authorized this restore:

```sh
docker compose stop postdot
docker compose run --rm --no-deps postdot restore --media --input /data/backups/pre-update.bundle
docker compose up -d --no-build --wait
```

Restore enables recovery hold. Login and reads work; mutations and delivery are
held. `/ready` can succeed with `checks.recovery: held`. An authorized installation
administrator must inspect recovered state and explicitly resume it in Studio's
Administration page, or via an All-projects API key with `instance:admin`
(`postdot settings recovery resume` or MCP `resume_after_restore`).
A backup may predate real provider effects: restoring it does not undo remote
posts and must not automatically trigger repeat delivery. Do not delete the hold
marker or retry ambiguous posts to make the system appear healthy.

## Replacement and upgrades

Upgrade from `0.1.0-alpha.14` to `0.1.0-alpha.15` and restoration of its pre-update
backup were validated on native AMD64 and ARM64 with recorded connections, queued work,
projects, channels, drafts and local media. Read the target release's evidence before each upgrade; a
restart alone does not prove migration or rollback safety. Back up data and
configuration, retain deployment secrets and the previous image, and confirm
compatibility. Image rollback alone does not reverse migrations. Version tags
are immutable; use a new version for corrected executables.

## Locked-out accounts

When a person lost both their authenticator app and backup codes, the operator
runs the offline `account reset-two-factor --email <address>` command in the
stopped container, as for password recovery. It keeps a pre-change backup and
writes an audit entry. Steps: https://postdot.app/docs/operations#reset-two-factor-authentication-for-an-account

## Alpha.10 upgrade

The new image applies migrations 0005 through 0013 at startup. Preserve your
pre-upgrade backup and deployment secrets.

## Assistant conversations

On releases through `0.1.0-alpha.12`, use the SQLite or PostgreSQL with local-media
profile for [Assistant](https://postdot.app/docs/assistant) conversations.
From `0.1.0-alpha.13`, the elected server hosts conversations in PostgreSQL and S3
installations. One replica needs no additional relay configuration. With several
replicas, use a peer-reachable private address for each server. Override the detected
address with `POSTDOT_ASSISTANT_INTERNAL_URL` when necessary.

Mount the entire conversation directory on shared storage with cross-host locks and
durable writes if transcripts must follow the elected server. With distinct volumes,
each server only sees its own transcripts. Stop Postdot before backing up or restoring
this directory separately. The default is `/data/assistant` in Compose and
`POSTDOT_ASSISTANT_DIRECTORY` can override it.
