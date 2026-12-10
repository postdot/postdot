# SPEC-024 Privacy-first usage telemetry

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
weekly usage pulse with strict data limits instead of a general analytics system.

## Decision

One weekly pulse, on by default, that sends nothing until a release provides an ingest
endpoint. The endpoint does not exist yet, so the shipped build-time constant is empty.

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
in code (`validateUsagePulse` in `@postdot/core`) and by the reference ingest.

Even bucketed, one week's field combination could still narrow down which
installation sent it, especially for rare combinations. The pulse stays coarse
on purpose: buckets instead of counts, kinds instead of platforms, and no
architecture, because the maintainers need release-family signals, not a census
of individual installations.

### When it sends

- The sender runs in the API process through the same leader-started runtime pattern
  as media reconciliation. It checks hourly and sends at most once per seven days,
  recording the last successful send in the database.
- Sending requires all of: the setting enabled, an endpoint configured, the
  disclosure notice shown to an administrator in the current endpoint cycle
  (see Disclosure), and no environment opt-out. If the endpoint is unset,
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

One installation switch, **Share weekly usage counts**, editable at runtime by an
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
`installation_error_reporting` setting and tracker DSN unchanged; the weekly pulse
never carries error data.

### Disclosure

- A calm one-time notice shows to installation administrators in Studio until one of
  them dismisses it. Dismissal is stored once per installation, so the notice does
  not return for other administrators. It links to the settings panel. The first
  showing records `notice_shown_at`, and nothing sends before it. The notice is
  keyed to the first release where an endpoint is configured: if an older notice
  was dismissed while no endpoint existed, the first sending release shows it
  again (and gates sending again) until an administrator sees it in that cycle.
- The settings panel shows **What is sent**: a plain-language list of the next
  pulse beside its exact JSON, rebuilt on each load, plus the endpoint state
  (configured or not, never the address of a private ingest is needed here
  because the build constant is public), the date of the last successful send,
  and the outcome of the last attempt when it failed. The preview shows the
  `nonce` as a literal placeholder, since a real nonce is generated at send
  time. Showing the exact JSON is a deliberate, owner-approved exception to
  ADR-103's no-JSON rule for Studio: disclosure of the exact bytes sent is the
  point of this panel, and everything around the JSON stays in plain words.
- A documentation page under self-hosting operations explains the pulse, the
  controls, and the ingest contract. The public privacy statement gains a short
  section stating the same facts as a draft for the owner to finalize before any
  endpoint is enabled.

## Ingest contract (reference implementation)

`tools/usage-ingest/` is a dependency-light Bun service the owner can deploy later.
It is not deployed by this change and no release points at it.

- Accepts `POST /pulse` with a JSON body up to a small size limit. Invalid bodies
  answer `400` and store nothing.
- Drops the source IP at the edge: the service never reads remote address or
  forwarded headers into storage or logs, and the deployment notes require the
  reverse proxy to keep them out of access logs for this route.
- Deduplicates by `nonce` within a rolling window, then stores only weekly
  aggregates: week, version family, os, database kind, deployment kind, and
  bucket counts. Raw pulses are kept at most 14 days, then only weekly totals
  remain, for at most 12 months. Small cells are suppressed in any public report.
  Counts are unauthenticated and best-effort: anyone can submit a forged pulse,
  so totals are a rough signal, never a billing record. Reports sit behind a
  token or the reverse proxy, and pulses outside a small window around the
  current week are rejected.
- The receiver still sees the source IP at the transport layer for the connection.
  That is a property of HTTP, stated in the privacy draft, not a field Postdot sends.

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
- Notice: dismissing the notice persists once per installation and the settings
  read reports it dismissed afterwards. Nothing sends before the notice is shown
  in the current endpoint cycle, and a configured endpoint starts a new cycle.
- Store: concurrent writers update one column at a time, so a send racing an
  opt-out never reverts the switch.
- Surfaces: API routes require an installation administrator, the MCP save tool
  requires `confirm: true`, and the CLI save validates its flag.

## Not in scope

Deploying an ingest endpoint, setting the build-time constant, per-feature or
per-command counters, release checks (the update notice keeps its own switch),
operator OpenTelemetry export (SPEC-016 part 3, unchanged), and any reporting from
the CLI, the MCP server or the n8n node.
