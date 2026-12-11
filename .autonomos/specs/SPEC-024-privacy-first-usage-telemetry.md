# SPEC-024 Privacy-first telemetry

- Status: accepted (owner, 2026-12-10). Owner: Operations.
- Builds on [the usage signals study](../reviews/2026-12-05-usage-signals-study.md),
  [SPEC-016](SPEC-016-diagnosing-a-running-installation.md) (which ruled out phoning home
  for diagnostics, a different surface) and
  [ADR-103](../decisions/ADR-103-studio-experience-principles.md) for Studio copy.
- Migration: `0057_installation_usage_telemetry.sql`. Numbering follows the
  merge order on 2026-12-10: 0055 goes to browser access (PR #279) and 0056 to
  OAuth agent sign-in, so telemetry takes 0057. Migration ids must stay
  contiguous, so this branch rebases onto a `main` that already carries 0055
  and 0056 before CI runs.

## Problem

The maintainers cannot tell which release families, databases and platforms real
installations use, so compatibility and deprecation choices rest on download counts.
Registry totals include automation and cannot be added together. The owner approved a
weekly telemetry pulse with strict data limits instead of a general analytics system.

## Decision

One weekly pulse, on by default, that sends nothing until a release sets the built-in
endpoint to the project receiver. The receiver code ships in this repository
(`services/telemetry`); the owner deploys it separately, and the shipped build-time
constant stays empty until the release that enables sending.

### What is sent

One JSON object per week (`schemaVersion: 1`):

- `week`: ISO week of the send, in UTC (for example `2026-W50`).
- `nonce`: a random identifier generated fresh for each pulse. It exists only so a
  retry of the same pulse can be deduplicated. There is no installation identifier.
- `versionFamily`: the major and minor release family (for example `0.5`), never the
  full build or revision.
- `os` (`linux`, `darwin`, `windows`, `other`), `databaseKind` (`sqlite`,
  `postgres`), `deploymentKind` (`docker`, `other`).
- `features`: booleans for email, single sign-on (`sso`) and the assistant being
  configured. Each is a coarse product boolean most installations share, so it
  says something about release families without singling an installation out.
- `labsEnabled`: a bucketed count of enabled Labs features. Which features are
  on stays on the installation.
- `counts`: coarse buckets for projects, members, publications in the last seven
  days, and `platformKinds`, a bucketed count of distinct platform kinds in use.
  Buckets are `0`, `1-5`, `6-20`, `21-100`, `100+`. Platform kinds come from the
  active channel version execution kind: a shipped built-in contract id,
  `manual`, `custom`, or `other` for a built-in id this release does not know.
  Which platforms an installation uses is never sent.

No other field is permitted. In particular: no names, no email addresses, no URLs, no
host names, no identifiers of people, projects, channels or installations, no content,
no IP address in the body, and no free-text field of any kind. The schema is enforced
in code (`validateUsagePulse` in `@postdot/core`) and by the receiver, which runs the
same validator.

Even bucketed, one week's field combination could still narrow down which
installation sent it, especially for rare combinations. The pulse stays coarse
on purpose: buckets instead of counts, kinds instead of platforms, and no
architecture, because the maintainers need release-family signals, not a census
of individual installations.

### When it sends

- The sender runs in the API process through the same leader-started runtime pattern
  as media reconciliation. It checks hourly and sends at most once per seven days,
  recording the last successful send in the database.
- Sending requires all of: the setting enabled, an endpoint configured, and
  no environment opt-out. If the endpoint is unset,
  nothing is sent and no failure is recorded. This is the state of every build
  until the owner sets the constant.
- The endpoint is a build-time constant in
  `apps/api/src/modules/usage-telemetry/endpoint.ts`, empty by default. The
  environment variable `POSTDOT_TELEMETRY_ENDPOINT` overrides it for testing a
  self-hosted ingest. An empty override disables sending. A set endpoint must
  use https and carry no credentials (plain http to a loopback address is
  allowed for local testing); anything else fails closed at startup with a
  warning and sends nothing.
- The first send waits a random delay inside the first week, so installations
  do not pulse in lockstep. After a failed send the sender backs off 1 h, then
  6 h, then 24 h. The pending `nonce` and `week` persist with the attempt and
  are reused until a send is acknowledged, so a retry deduplicates at the
  ingest instead of double-counting.
- Turning the setting off takes effect at once, with no restart, and stops any
  send that has not started. A pulse already on its way may still arrive, and
  a pulse already delivered cannot be recalled.

### Control

One installation switch, **Send anonymous telemetry**, editable at runtime by an
installation administrator in Studio (Settings, Installation, General), through the
API (`GET` and `PUT /api/settings/usage-telemetry`, API keys need `instance:admin`),
through MCP (`get_usage_telemetry_settings` reads, `save_usage_telemetry_settings`
writes with `confirm: true`), and through the CLI
(`postdot settings usage-telemetry get|save`). The n8n node gets no switch and no
reporting.

Environment seeds and overrides:

- `POSTDOT_TELEMETRY=false` seeds the switch off on a new installation. A saved
  choice always wins on later restarts.
- `DO_NOT_TRACK=1` is a hard override: while it is set, the effective setting is off
  and nothing is sent, whatever the saved switch says. Settings responses report the
  effective value and name the override.

Error reporting stays separate and off by default. It reuses the existing
`installation_error_reporting` setting and tracker DSN unchanged; the telemetry
pulse never carries error data.

### Disclosure

There is no in-app notice: no header pill, popover or one-time banner
(owner feedback, 2026-12-11). Disclosure lives where administrators already
look:

- The public privacy statement (Application data and privacy) states what a
  pulse contains, that current builds send nothing, and where to switch it
  off.
- The self-hosting operations page (Telemetry) gives the full field list,
  the sending conditions and the ingest contract.
- The settings row itself: **Send anonymous telemetry** with one short hint,
  and **See what is sent**, which opens the exact JSON of the next pulse in a
  compact dialog. The preview shows the `nonce` as a literal placeholder,
  since a real nonce is generated at send time. Showing the exact JSON is a
  deliberate, owner-approved exception to ADR-103's no-JSON rule for Studio:
  disclosure of the exact bytes sent is the point, and everything around the
  JSON stays in plain words.
- The release notes of the first version that sets an endpoint disclose
  that sending starts, with the same controls named.

Sending needs no notice state. The `notice_*` columns from migration 0057
stay in the tables, unused, rather than a destructive migration; the
notice-dismiss and notice-shown endpoints are removed.

## Ingest contract (Cloudflare Worker receiver)

`services/telemetry/` is a Cloudflare Worker with a D1 database. The owner deploys
it at `telemetry.postdot.app` after reviewing this change; no release points at it
until a later release sets the build-time constant.

- Accepts `POST /v1/pulse` over https with a JSON body up to 4 KiB and content type
  `application/json`. A wrong content type answers `415`, an oversized body `413`,
  and a schema failure `400`. Invalid bodies store nothing.
- Validates with the same `validateUsagePulse` from `@postdot/core` that the sender
  runs, so receiver and sender cannot drift. Unknown fields are rejected.
- Accepts only pulses for the current week or the two weeks before it (plus one week
  of clock skew ahead), so stale or forged floods cannot rewrite old totals.
- Never stores or logs the client address, user agent, headers or any other request
  metadata: the schema has no column for them and the Worker reads none of them.
  Only the validated bucketed fields plus a received timestamp are stored.
- Deduplicates by `nonce` and week: a retry answers `200` and changes no totals.
- A per-edge rate limiting binding caps accepted pulses per minute under one
  constant key, so the limiter keeps no address either.
- Raw pulses are kept at most 90 days. A daily cron trigger rolls each aged week
  into weekly totals, deletes its raw rows in batches, and deletes totals older
  than twelve months. The stats read aggregates raw pulses in SQL and merges in
  the rolled-up totals, and groups with fewer than 5 installations are suppressed.
  Received times are stored at day granularity only.
- `GET /stats` returns the weekly aggregates as JSON, or a minimal HTML table when
  asked. It sits behind a Cloudflare Access policy on `/stats*` configured outside
  code, and the Worker also requires the `Cf-Access-Jwt-Assertion` header to be
  present as defense in depth. Without the Access policy that header check alone
  proves nothing, because anyone can send a fake header.
- Counts are unauthenticated and best-effort: anyone can submit a forged pulse, so
  totals are a rough signal, never a billing record.
- The receiver still sees the source address at the transport layer for the
  connection. That is a property of HTTP, stated in the privacy draft, not a field
  Postdot sends.

## Tests

- Payload schema: the pulse builder emits exactly the permitted keys, validation
  rejects forbidden and unknown fields, and no string value carries an email
  address, a URL or a name-like identifier.
- Bucketing: every boundary value maps to the documented bucket.
- Opt-out paths: saved switch off, `POSTDOT_TELEMETRY=false` seed, `DO_NOT_TRACK=1`
  override, and unset endpoint each block sending. No send happens when the endpoint
  is unset even with the switch on.
- Weekly scheduling: a pulse is due only seven days after the last successful send,
  and a successful send records its time so the next pulse waits. The first send
  waits a random delay inside the first week; failures back off 1 h, 6 h, then
  24 h, reusing the pending nonce and week until acknowledged.
- No notice gate: with the switch on and an endpoint configured, a pulse
  sends with no notice state recorded, and the settings read exposes no
  notice fields.
- Store: concurrent writers update one column at a time, so a send racing an
  opt-out never reverts the switch.
- Receiver: a valid pulse is stored with only the validated fields, a repeated
  nonce and week is idempotent, invalid and stale pulses store nothing, no client
  address or user agent reaches storage, weekly stats suppress small groups, and
  the cron retention rolls aged weeks into weekly totals and prunes them.
- Surfaces: API routes require an installation administrator, the MCP save tool
  requires `confirm: true`, and the CLI save validates its flag.

## Not in scope

Deploying the receiver (owner task after review) and setting the build-time constant
(a later release), per-feature or
per-command counters, release checks (the update notice keeps its own switch),
operator OpenTelemetry export (SPEC-016 part 3, unchanged), and any reporting from
the CLI, the MCP server or the n8n node.
