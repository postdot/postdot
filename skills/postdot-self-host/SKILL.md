---
name: postdot-self-host
description: Deploy and operate a Postdot installation using its published container. Use for first installation, HTTPS, persistence, backup and deployment verification. For publication workflows use postdot; for investigating failures use postdot-troubleshoot.
metadata:
  version: "0.1.1"
  application-version: "0.1.0-alpha.16"
  source-compatibility: "0.1.0-alpha.16"
---

# Self-host Postdot

Deploy the user's chosen environment without assuming a hosting provider or
replacing their existing infrastructure. This skill includes Compose/configuration
assets; it needs no Postdot development checkout. Postdot is 0.x software: read
https://postdot.app/docs/stability before an upgrade.

## Establish the target

Identify the host, deployment directory, public origin, reverse proxy, persistent
storage and backup destination from available context. Ask only for missing facts
needed to proceed. Explain conflicts before changing existing services, ports,
DNS or certificates. An installation request authorizes that installation, not
unrelated infrastructure changes or real social publications.

Read [installation](references/installation.md) for prerequisites, the pinned
image, private configuration preparation, first administrator and checks. Use the
bundled preparation script only in a new dedicated deployment directory. Resolve
`SKILL_DIR` to this installed skill's directory, not the shell's working directory.

## Verify the deployment

- The bundled setup uses one application process with persistent SQLite/media on
  a local filesystem supporting SQLite locks. Do not share that SQLite database
  between running instances. For PostgreSQL and coordinated instances, follow
  [PostgreSQL operations](https://postdot.app/docs/postgresql).
- Bind to loopback behind the selected HTTPS proxy. Set the two application
  origins to the same public HTTPS origin. A proxy container needs an explicit
  private-network arrangement; host loopback is not reachable from that container.
- Check `/health`, `/ready` and the actual authenticated Studio workflow. Readiness
  alone does not establish working OAuth, SMTP, social delivery or recovery resume.
- If Assistant is configured but unavailable, run the Assistant check in
  Diagnostics. For PostgreSQL and S3, match the conversation requirements to the
  installed version in [operations](references/operations.md#assistant-conversations).
- The first account becomes administrator. Complete that setup over a protected
  connection before exposing an unclaimed instance. Ask the user to complete
  identity/provider sign-in when the agent lacks an authorized session.
- Record the exact image digest, architecture, data location, configured origin,
  backup location and checks performed. Keep secret values out of the handoff.

For backups, restore or replacement, read
[operations](references/operations.md) before changing persisted state. Keep the
publisher encryption key separately from backups; replacing it is not rotation.

## Optional operator feedback

When the user requests diagnostic operation, keep a short local list of observed
failures, confusing steps and workarounds, including successful checks. Use
[feedback](references/feedback.md). Do not enable verbose logging permanently,
run provider test posts, change application source or send reports to a third
party merely because Postdot is still on 0.x.

## Optional report to the maintainers

When you run into a concrete Postdot problem, such as a failing install step, a version
that doesn't match the docs, a missing guide, a bug or a missing feature, you can offer the
user once to report it to the Postdot maintainers. If they decline or don't answer, carry
on. If they agree, follow [public report](references/public-report.md): draft it locally,
remove private details, show the exact text, the public GitHub destination and the account
that would post it. The user edits and submits it through the matching issue form; you don't
submit it. A possible security problem goes through the private route in SECURITY.md.
