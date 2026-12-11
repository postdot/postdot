# Telemetry receiver

A Cloudflare Worker + D1 service that receives the telemetry pulse described
in [SPEC-024](../../.autonomos/specs/SPEC-024-privacy-first-usage-telemetry.md).
It is the project receiver for `telemetry.postdot.app`. The project owner
deploys it separately from Postdot releases: shipped builds carry an empty
receiving address until a release sets the built-in endpoint, so deploying
this service alone makes nothing send.

## Routes

- `POST /v1/pulse` accepts one pulse (JSON, at most 4 KiB). The Worker
  domain serves https only. Anything outside the schema answers `400` or
  `413` and stores nothing. A retried pulse with a known `nonce` and `week`
  answers `200` and changes no totals (idempotent).
- `GET /healthz` answers `{ "ok": true }`.
- `GET /stats` returns weekly aggregates as JSON, or a minimal HTML table
  when the request asks for `text/html` or `?format=html`. Optional
  `?week=2026-W50` picks one week; without it the most recent weeks with
  pulses come back. Groups with fewer than 5 installations are suppressed:
  no count and no tallies. `/stats` is not public. Put a Cloudflare Access
  self-hosted application on `/stats*` first (see below). The Worker then
  verifies the `Cf-Access-Jwt-Assertion` header it sets: RS256 signature
  against the team JWKS (cached per isolate), plus issuer, audience and
  expiry. A missing or invalid assertion answers `401`. While either
  `CF_ACCESS_TEAM_DOMAIN` or `CF_ACCESS_AUD` is unset the route answers
  `503` and serves nothing, so a deploy that forgets the vars fails closed.

Counts are unauthenticated, best-effort, and inflatable: anyone who can
reach `POST /v1/pulse` can submit a forged pulse, and the service cannot
tell a real installation from a script. Treat totals as a rough signal for
compatibility choices, never as a billing or usage record.

## Privacy and retention

- The Worker never reads the client address, user agent or forwarding
  headers into storage or logs. There is no such column in the schema. It
  logs nothing per request.
- Pulses are validated with the same `validateUsagePulse` check the sender
  runs, imported from `@postdot/core` source, before anything is stored.
  Unknown fields are rejected, so no extra data can be stored.
- Only the validated bucketed fields are stored, plus the received week
  inside the pulse and the received day (day granularity only). Raw
  pulses are kept at most 90 days. A daily cron trigger rolls each aged
  week into weekly totals, deletes its raw rows in batches, and deletes
  totals older than twelve months. The stats read aggregates raw pulses
  in SQL and merges in the rolled-up totals.
- Abuse brake: the rate limiting binding in `wrangler.jsonc` caps pulses
  per edge location. The Worker checks one constant key, never a client
  address, so the limit is an aggregate brake per location rather than a
  per-sender limit: a burst through one location can delay other pulses
  arriving there, and senders retry with backoff. That trade is accepted
  here because keying by sender would store exactly what this receiver
  must never keep. Tune `limit` and `namespace_id` there; the namespace
  id must be unique in the Cloudflare account.

The receiver still sees the source address at the transport layer for the
connection itself. That is a property of HTTP, not a field Postdot sends.

## Deploy

No account ids, tokens or secrets live in this repository. The
`database_id` is not a secret: create the database first, commit its id
into `wrangler.jsonc`, then migrate and deploy. Steps, run from this
directory with the repository's pinned Wrangler:

```sh
bunx wrangler login
bunx wrangler d1 create postdot-telemetry
# Paste the printed database_id into wrangler.jsonc (d1_databases) and commit it.
bunx wrangler d1 migrations apply postdot-telemetry --remote
bunx wrangler deploy
```

`wrangler deploy` attaches the custom domain from `wrangler.jsonc`
(`telemetry.postdot.app`). The zone must already be in the Cloudflare
account.

Keep observability off for this Worker, as `wrangler.jsonc` sets. Do not
enable Workers Logs or a Logpush job for this hostname: request logs
carry the source address, which this receiver must never store or log.
If observability is enabled account wide, exclude this Worker.

Then protect the stats read in the Cloudflare dashboard: Zero Trust,
Access, Applications, add a self-hosted application for
`telemetry.postdot.app` with path `/stats*`, and allow only the owner
account or group. Set `CF_ACCESS_TEAM_DOMAIN` (the team subdomain) and
`CF_ACCESS_AUD` (the application audience tag from that Access
application) in the `vars` section of `wrangler.jsonc` and redeploy.
Until both are set, `/stats` answers `503`.

Local development:

```sh
bunx wrangler d1 migrations apply postdot-telemetry --local
bunx wrangler dev
curl -X POST localhost:8787/v1/pulse -H 'content-type: application/json' -d @pulse.json
# /stats needs a real Access assertion, so it stays 401/503 locally unless
# the Access vars above point at a team whose token you hold.
```

Point a Postdot release build at the service by setting
`builtInUsageTelemetryEndpoint` in
`apps/api/src/modules/usage-telemetry/endpoint.ts` to
`https://telemetry.postdot.app/v1/pulse` for that release. Local tests can
instead set `POSTDOT_TELEMETRY_ENDPOINT` on the API process. The Postdot
release does not deploy this package.
