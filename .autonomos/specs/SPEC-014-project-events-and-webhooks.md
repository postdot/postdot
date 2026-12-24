# SPEC-014 Project events and webhooks

Status: accepted (owner, 2026-11-19); shipped in 0.1.0-alpha.10 (API-695, API-696, UX-697, DOCS-698, INT-699) with CLI and MCP parity completed on milestone/alpha-11 (CLI-723). Owner: API. Source: ISSUE-210.
Tasks: API-695 (delivery engine), API-696 (due sweep), UX-697 (Studio), DOCS-698, INT-699 (n8n trigger).

## Problem

Nothing outside Postdot learns that something happened inside it. An automation or an agent
cannot start when a draft is created, a review is requested, a publication fails, or a manual
publication becomes due. Manual channels need it most: an external script or agent could post
on a platform Postdot cannot reach, then report the URL back.

What exists today:

- A durable, ordered journal (`audit_events`, with a sequence) written in the same
  transaction as each change. The project event stream (SSE) rereads it, but only for human
  sessions.
- The custom HTTP channel: a destination that receives a post at its scheduled time
  (`publication.delivery`), signed with HMAC SHA-256. It is a way to publish, not a way to
  observe.
- Manual publication tools for machines: `list_due_manual_publications` and
  `publish_manual_publication` (API, MCP, CLI), which record a manual post as published with
  its URL.
- Notifications (Studio, e-mail) for published, failed and ambiguous outcomes.

## Decision

A project can have **webhook subscriptions**. Each one sends chosen project events to one
HTTPS endpoint, signed, retried, and logged. Events come from the journal, so a delivered
event always describes a committed change, and nothing is lost when Postdot restarts.

### Two different needs, two tools

- "Postdot should send this post to my system at its time": a **custom HTTP channel**
  (existing). The external system is the platform; Postdot schedules and records the outcome.
- "My system should know when something happens, and maybe act": a **webhook subscription**
  (this spec). The external system decides what to do, and reports back through the API.

Documentation explains the choice with the manual-channel example on both sides: a custom
HTTP channel when the external tool publishes on its own and answers at once; a subscription
to `publication.due` plus `publish_manual_publication` when a person or agent works the queue.

### Event catalogue (version 1)

Public names are a stable contract, separate from internal journal actions, so internal
actions can change without breaking subscribers.

| Event                          | When                                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------------------- |
| `post.created`                 | A post and its first publications were created                                                    |
| `post.updated`                 | The post text, title or media changed                                                             |
| `publication.scheduled`        | A publication got a date, or its date changed                                                     |
| `publication.cancelled`        | A scheduled publication was cancelled                                                             |
| `publication.review_requested` | A publication was submitted for approval                                                          |
| `publication.review_decided`   | An approval request was approved or rejected (`decision` field)                                   |
| `publication.due`              | A manual publication reached its time and waits for a person or a tool                            |
| `publication.published`        | A publication went out (automatic) or was recorded as published (manual), with its URL when known |
| `publication.failed`           | An automatic delivery failed for good (no retry left)                                             |
| `publication.needs_review`     | An automatic delivery may or may not have happened (ambiguous)                                    |

`publication.due` needs one addition: a sweep (the existing scheduler loop) writes a
`publication.due` journal entry once per manual publication when its time passes, so the
event is durable and never sent twice for the same due time.

Channel, media and access events are left out of version 1: no use case asks for them yet.

### Payload: thin, with links

```json
{
    "id": "evt_…",
    "type": "publication.due",
    "createdAt": "2026-11-19T10:00:00Z",
    "projectId": "…",
    "data": {
        "postId": "…",
        "publicationId": "…",
        "channelId": "…",
        "state": "ready",
        "scheduledAt": "…",
        "deliveryMode": "manual",
        "externalUrl": null
    },
    "links": { "studio": "https://…/publications/…", "api": "/api/projects/…/publications/…" }
}
```

The payload never carries the post text, media or titles. A subscriber that needs them reads
them with its own API key, under its own permissions. This keeps private drafts off third-party
logs, keeps payloads small and stable, and avoids a second permission model for webhooks.

### Delivery

- Headers and signature reuse the custom HTTP scheme, so one verifier works for both:
  `x-postdot-event`, `x-postdot-delivery-id`, `x-postdot-timestamp`,
  `x-postdot-signature: sha256=<hex HMAC of "timestamp.body">`, `x-postdot-webhook-version`.
- Endpoints go through the same address authorization as custom HTTP channels (HTTPS, no
  private or link-local addresses unless the instance allows them, pinned resolved address).
- At least once. Each subscription keeps a cursor in the journal; a delivery is acknowledged
  by any 2xx within 10 seconds. Failures retry with backoff (about 1 min, 5 min, 30 min, 2 h,
  6 h, then every 12 h) up to 3 days, keeping order per subscription. Receivers deduplicate
  with the event `id`.
- After 3 days of failures the subscription pauses itself and the project admins get a
  notification. Resuming continues from the cursor, so nothing is skipped.
- Multi-instance: one dispatcher per subscription at a time, through a database lease like
  publication execution claims.

### Delivery log

Each subscription keeps its last 100 attempts: event, time, response status, duration, and the
first 1 KB of the response (secrets redacted). A person can send a test event and redeliver
one event. This is what makes webhooks debuggable without server access (see ISSUE-216).

### Who can do what

- Managing subscriptions is a project administration action: project admins in Studio, API
  keys with a new capability `webhook:manage` scoped to the project.
- The signing secret is generated by Postdot, shown once, and can be rotated (the old one
  stays valid for 24 h so receivers can switch).
- Subscriptions see project events only; no instance-wide events in version 1.

### Surfaces

- Studio: Project settings, "Webhooks": list, create (URL, events, secret shown once), pause,
  test, delivery log. One form, no JSON.
- API: `/api/projects/{projectId}/webhooks` (CRUD, test, redeliver, deliveries), in the
  OpenAPI contract and the generated client.
- MCP and CLI: list, create, pause, test, deliveries.
- n8n: a "Postdot Trigger" node that creates a subscription when a workflow is activated and
  removes it when deactivated (separate task, after the API).
- Docs: a "Webhooks" page with the event catalogue, payload, signature verification snippets
  (Node, Python), and the manual-channel recipe.

### Claiming a manual publication

Two agents watching `publication.due` could both post the same thing. Version 1 relies on the
existing write rule: `publish_manual_publication` requires the publication's current revision,
so the second recording fails with a conflict. The docs tell tools to record the URL right
after posting. A real claim (a short lease that hides the publication from others) is left
for later, if a case shows the conflict is not enough.

## Not in scope

Custom payload templates (the custom HTTP channel does that), inbound webhooks, instance-wide
events, event replay beyond the retry window, and per-event filters such as "only this channel".

## Owner decisions (2026-11-19)

1. Thin payload with links, no post content.
2. Version 1 catalogue as listed; channel events stay out.
3. Version 1 sends signed JSON for tools only; readable Slack or Discord messages are later.
