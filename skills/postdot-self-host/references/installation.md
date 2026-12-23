# Install Postdot 0.12.0

Requires Docker Engine with Compose v2.36 or newer (the browser sidecar's
named networks need 2.36), Python 3 for the optional preparer, and an
operator-controlled host. Supported image platforms: Linux AMD64 and ARM64.
The matching application source is commit
`b369e9365eef8fa43adce9f4410e75f20ee0ea6d` in `postdot/postdot`.

Image:
`ghcr.io/postdot/postdot:0.12.0`

Pinned manifest:
`ghcr.io/postdot/postdot@sha256:0fc3461118b4e72218bb23b8be37343db985551dc9433d2505ac7f6b1e1eac23`

## Prepare private configuration

Choose a new directory and an origin before executing. Set `SKILL_DIR` to the
installed `postdot-self-host` directory, and `DEPLOY_DIR` to that new destination.
The script refuses a nonempty destination and writes no secret to stdout:

```sh
python3 "$SKILL_DIR/scripts/prepare.py" "$DEPLOY_DIR" --origin https://social.example.com
cd "$DEPLOY_DIR"
docker compose config --quiet
docker compose pull
```

For a protected local installation use `--origin http://127.0.0.1:3000`.
`--port` changes the host-loopback binding; when using a local origin, make its
port match. The public HTTPS origin can use the proxy's normal port independently.
The script generates three independent secrets, pins the published digest and
copies the bundled Compose file. It starts no services. Review `.env` privately;
never paste `docker compose config` output or environment values into a report.
Without Python, copy the two assets into a new private directory, copy the env
example to `.env`, set mode 600, generate three independent 32-byte secrets using
a secure tool, and set `POSTDOT_IMAGE` to the pinned manifest above.

## Start and claim

```sh
docker compose up -d --no-build --wait
curl --fail --silent --show-error http://127.0.0.1:3000/health
curl --fail --silent --show-error http://127.0.0.1:3000/ready
```

Adapt the readiness port if `--port` changed it. Set up the chosen HTTPS proxy
with a protected route first; complete initial account creation before opening
public access. For a remote loopback-only bootstrap, use the user's authorized
SSH tunnel/proxy arrangement. Do not weaken cookie/origin security to bypass it.

Read the one-time bootstrap token with
`docker compose exec postdot cat /data/bootstrap-token` and give it to the user
privately; do not print it into shared logs. Open Studio at the configured
origin, enter the token and create the first administrator account,
create a project and a manual channel, then save/reopen an unscheduled draft.
These checks need no provider request. On a new empty installation, a controlled
restart can verify that the project/draft persist. On an existing installation,
consider scheduled work before restarting; it may interrupt delivery.

Verify HTTPS, application access and a persistence check separately. If readiness
fails, inspect a bounded log interval and retain the existing volume/configuration.
Do not delete volumes or lock/WAL files to force startup.

## Provider connections and email

Connect providers in Studio using an authorized human session. Machine API keys
cannot complete built-in publisher OAuth. The exact OAuth requirements vary:
public Bluesky metadata/callbacks must be reachable at their configured HTTPS
URLs; loopback development uses a distinct profile. Do not invent a universal
callback URL. Inspect the provider's configuration UI and the matching version's
[provider requirements](https://github.com/postdot/postdot/blob/b369e9365eef8fa43adce9f4410e75f20ee0ea6d/apps/docs/content/docs/%28self-hosting%29/%28deployment%29/provider-configuration.mdx).

SMTP is optional. Without it, automatic verification/password-reset emails and
email alerts are unavailable. Copyable invitation links remain available. Do not
make invitation verification mandatory before configuring working email delivery.
An SMTP check sends a real email; use a recipient authorized by the user.

The running installation exposes its API contract at `/openapi/json`. Match the
installed release rather than assuming the repository's latest branch applies.

## Sign-in security

Studio offers two-factor authentication, passkeys and single sign-on with the
user's OpenID Connect provider. These are runtime settings: an administrator sets
them in Studio (**Settings → Installation → Sign-in and security**), the API, MCP or
`postdot settings security|single-sign-on`.
`POSTDOT_OIDC_*` variables in the environment file only seed single sign-on; leave
them unset unless the user asks, and never put a client secret on a shared command
line. Passkeys need the HTTPS domain set in `POSTDOT_WEB_ORIGIN`. Register
`<BETTER_AUTH_URL>/api/auth/callback/postdot-oidc` in the provider. Guide:
https://postdot.app/docs/sign-in-and-security/
