# SPEC-016 Diagnosing a running installation

Status: implemented on milestone/alpha-10 (OPS-704, UX-705, OPS-706, DOCS-707). Accepted by the owner 2026-11-19. Owner: Operations. Source: ISSUE-216.
Tasks: OPS-704 (diagnostics page and report), UX-705 (failure explanations), OPS-706 (OpenTelemetry export), DOCS-707.

## Problem

When something fails on a self-hosted instance, the person who runs it is often alone: no
vendor support, sometimes no shell access (managed Kubernetes, a NAS, a PaaS). Today:

- Studio says that something failed, not always why. The SMTP test now names the failed
  step (GH #49), webhook deliveries keep their last 100 attempts, the single sign-on form
  explains a bad issuer. Other places still show generic text: provider connection
  failures, media processing failures, worker errors that never reach a person.
- `/health`, `/ready` and Prometheus `/metrics` describe the process, for machines.
- Logs (pino, `LOG_LEVEL`) need server access and contain more than a person should paste
  into a public issue.
- There is no way to hand a helper a summary of the installation that is safe to share.

Constraints: nothing phones home, no third-party telemetry by default, secrets and post
content never leave the instance unless the operator decides it.

## Proposal

Three parts, each shippable alone, in this order.

### 1. Say what failed, where people look

A rule for every operation that can fail in front of a person: name the step that failed,
give a reason that is safe to show (no secret, no raw stack), and the next action. Apply it
where it is missing today, starting with the most frequent: provider connection and token
refresh, media processing and import from URL, publication delivery errors (the stored
`error_message` mapped to a sentence per known code), recovery hold. Each failure keeps a
short code that support and docs can refer to.

### 2. A Diagnostics page and a shareable report

For instance administrators, in Studio (System, "Diagnostics"), with the same data through
the API (`GET /api/diagnostics`), MCP and `postdot diagnostics`:

- **Live checks**, run on demand: database, scheduler and workers, recovery state, media
  storage (write and read back a probe), e-mail server reachable (connect and greet, no
  e-mail sent), identity provider discovery, each configured platform's API host
  reachable (DNS and TLS only), server clock compared with the database, free disk space
  for SQLite and local media.
- **Recent problems**: the last failures across the installation (failed deliveries,
  webhook pauses, e-mail errors, worker errors), each with time, code, safe message,
  affected project and a link to the item when there is one.
- **Download report**: a text file with the version and image digest, what is configured
  (database kind, storage kind, e-mail on or off, single sign-on on or off, which
  platforms have applications, never their values), the live checks, the recent problems
  without project names or content, and counts (projects, channels, publications by
  state). Studio shows the full report before download; nothing is sent anywhere.

### 3. Optional OpenTelemetry export

For operators who run a collector (Grafana, SigNoz and similar tools): traces for HTTP requests,
scheduled work and outgoing platform calls, plus logs, sent with the standard `OTEL_*`
variables to the operator's endpoint. Off by default. Prometheus metrics stay as they are.

## Decisions for the owner

1. **Scope now.** (a) Parts 1 and 2 now, part 3 later (recommended: parts 1 and 2 help
   every user; part 3 helps the few with a collector). (b) All three. (c) Part 2 only.
2. **Where recent problems are kept.** (a) A small table in the database, the last 500 or
   14 days, shared by all instances and kept across restarts (recommended). (b) Memory
   only: simpler, lost on restart, per instance.
3. **OpenTelemetry settings.** (a) Standard `OTEL_*` environment variables only, with
   Studio showing whether export is on and where (recommended: the collector is
   infrastructure, configured where the deployment lives, and every OpenTelemetry tool
   expects these variables; this is a deliberate exception to settings in Studio).
   (b) Also editable in Studio, at the cost of reloading the telemetry pipeline at runtime.
4. **Report contents.** (a) No log lines at all, only the structured data above
   (recommended: safe to paste into a public issue). (b) Also the last error log lines,
   redacted, with a warning to read them before sharing.

## Not in scope

Sending reports or crash data to the Postdot project, remote access for support, log
storage or search inside Postdot.

## Owner decisions (2026-11-19)

1. All three parts are in scope. Parts 1 and 2 come first; part 3 follows once OpenTelemetry
   instrumentation is confirmed to work on Bun at a reasonable cost.
2. Recent problems live in a database table (last 500 or 14 days).
3. OpenTelemetry uses the standard `OTEL_*` variables; Studio shows whether export is on. The
   owner sees this as infrastructure, not an exception to settings in Studio, unlike sign-in
   or platform applications. Runtime control can be reconsidered if it becomes a chore.
4. The report contains structured data only, no log lines.

