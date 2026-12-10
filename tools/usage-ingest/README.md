# Weekly usage count ingest (reference)

A small Bun service that receives the weekly usage count described in
[SPEC-024](../../.autonomos/specs/SPEC-024-privacy-first-usage-telemetry.md).
It is a reference implementation for the project owner to deploy later. No
Postdot release points at it: shipped builds carry an empty receiving address
and send nothing.

## Run

```sh
PORT=8787 USAGE_INGEST_DB=./usage-ingest.sqlite INGEST_REPORT_TOKEN=... bun run server.ts
```

`PORT` defaults to 8787. `USAGE_INGEST_DB` defaults to
`usage-ingest.sqlite` in the working directory. The service validates each
body with the same `validateUsagePulse` check the sender runs, imported
directly from `packages/core` so the tool needs no workspace entry.

Counts are unauthenticated, best-effort, and inflatable: anyone who can reach
`POST /pulse` can submit a forged count, and the service cannot tell a real
installation from a script. Treat totals as a rough signal for compatibility
choices, never as a billing or usage record. The service caps request bodies
at 16 KiB and accepts only pulses for the current week or the two weeks
before it (plus one week of clock skew), which limits stale or forged floods
but cannot authenticate senders.

## Routes

- `POST /pulse` accepts one count (JSON, at most 16 KiB). Invalid bodies
  answer `400` and store nothing. A retried count with a known `nonce`
  answers `200` with `deduplicated: true` and changes no totals.
- `GET /healthz` answers `{ "ok": true }`.
- `GET /report?week=2026-W50` returns weekly aggregates for one week. Groups
  with fewer than 5 installations are suppressed. When `INGEST_REPORT_TOKEN`
  is set, reports require `Authorization: Bearer <token>`; when it is unset,
  restrict this route at the reverse proxy instead.

## Privacy and retention

- The service never reads the source address or forwarding headers into
  storage or logs. It logs only the pulse week and the outcome.
- Deduplication by `nonce` covers the raw retention window: raw pulses are
  kept at most 14 days, then only weekly totals remain, for at most
  12 months. Pruning runs at startup and then hourly.
- Weekly totals hold counts per release family, system, architecture,
  database kind and deployment kind, plus feature tallies and bucket tallies.
  Raw pulses hold only the validated count fields.

The receiver still sees the source address at the transport layer for the
connection itself. That is a property of HTTP, not a field Postdot sends.

## Deployment notes

- Put the service behind a reverse proxy that terminates TLS. Keep the
  `/pulse` route out of the proxy access log, or redact the address field for
  that route: the service itself never logs it, but a default proxy log would
  record it.
- Point one Postdot release build at the service by setting
  `builtInUsageTelemetryEndpoint` in
  `apps/api/src/modules/usage-telemetry/endpoint.ts` for that release. Local
  tests can instead set `POSTDOT_TELEMETRY_ENDPOINT` on the API process.
- Back up the SQLite file with the rest of the deployment, or run the service
  where losing totals is acceptable. `GET /report` is the only read path.
