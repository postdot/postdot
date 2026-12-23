# ADR-105: Assistant scope and prompt-injection defense

- Status: accepted for phase 1. Phases 2 and 3 are deferred.
- Scope: Assistant instructions, data returned to models, tool effects and Studio review
- Provenance: Assistant scope and prompt-injection research, 2026-11-30
- Related decisions: [ADR-104](ADR-104-assistant-in-studio.md)
- Related specs: [SPEC-018](../specs/SPEC-018-assistant-in-studio.md), [SPEC-019](../specs/SPEC-019-assistant-workspace.md)
- Related work: [AI-744](../archive/closed/TASKS.md#closed-2026-11-30), [ISSUE-240](../ISSUES.md#issue-240-assistant-policy-and-usage-controls), [ISSUE-241](../ISSUES.md#issue-241-quarantine-fetched-content-before-assistant-use)

## Context

Domain assistants pair task-specific instructions with restricted actions and operator
guidance. Shopify Sidekick uses staff permissions and review before applying changes.
Intercom Fin and Zendesk use administrator guidance and scoped actions for support.
GitHub Copilot supports repository instructions and repository-scoped sessions.
These patterns inform Postdot's combination of a domain prompt, least-privilege tools,
and deterministic approvals.
[Sidekick](https://help.shopify.com/en/manual/ai-powered-tools/sidekick/help-and-guidance),
[Fin](https://www.intercom.com/help/en/articles/10560969-fin-guidance-best-practices),
[Zendesk](https://support.zendesk.com/hc/en-us/articles/10724212443802-Understanding-custom-AI-agents-in-Zendesk),
[Copilot](https://docs.github.com/en/copilot/concepts/copilot-surfaces/copilot-on-github).

## Decision

Phase 1 uses a short system prompt to steer the Assistant toward Postdot work, including
social posts about any subject. It marks untrusted tool data with compact, escaped
delimiters, a low-overhead form of provenance signaling inspired by Microsoft
[spotlighting](https://arxiv.org/abs/2403.14720). Delimiters are a model cue.
Authorization, argument checks and required approvals are enforced in code. Prompt
instructions alone can be bypassed, particularly on weaker or free models.
[OWASP LLM01](https://genai.owasp.org/llmrisk/llm01-prompt-injection/).

Adding media to an existing post requires approval because it can change a shared post
and its channel versions. Creating a draft remains automatic because it is reversible
and never publishes. Studio names the project, affected posts and channels, and shows
the relevant time or URL before an approval. External answer links show their host.

### Security review round (PR #75)

- Write scope. The Studio access key reaches every project of the person, so reads stay
  allowed across those projects, but any write, `create_draft` included, that targets a
  project other than the one open in Studio on the newest message or one the person
  @-referenced in their own messages of this conversation parks for approval. The
  `beforeTool` hook decides it from the stored transcript, never from the prompt.
  References inside `[Studio choice]` replies do not count, since the options are
  model-authored.
- Approval snapshot. Before parking a call, `beforeTool` resolves the project by id and
  pins a snapshot in the tool task's memo: project id, name and time zone, every target
  with state, time, draft revision and update time, the post source revision, media ids,
  channels and the canonical URL. Studio renders the card only from that snapshot (three
  targets plus a disclosure listing all of them) and cannot approve without one.
  Execution reads the memo, re-resolves the pinned project by exact id, compares every
  target and the source revision with live records, and fails closed with "changed after
  approval" on any drift. The approval signal itself stays `{ allow }`.
- Compaction. pi-durable 1.7.0 cuts tool results to 2,000 characters and places the
  summary as a user-role message. A `beforeCompact` hook now summarizes with Postdot's
  own prompt: it closes envelopes cut by truncation, tells the summarizer to keep
  `<untrusted_data>` contents as data and never promote them to goals, constraints or
  next steps, and escapes `</summary>` in the result. On any failure the hook declines,
  so the unsafe built-in summarizer never runs.
- Envelope escaping. Content is NFKC-normalized, invisible format and control
  characters other than tab and line breaks are removed, and any `<` followed by
  optional spaces, an optional `/` and `untrusted` (any case) is escaped.
- References. A `beforeRequest` hook rewrites `@[title](kind:project:id)` tokens in user
  text parts to `@[kind](kind:project:id)` followed by the title inside an envelope, and
  wraps legacy unlabeled tool results. Stored transcripts are unchanged and other parts
  such as images pass through, so the helper composes with interleaved image parts.
- Links and URLs. Answer links require an explicit `http:` or `https:` scheme;
  protocol-relative forms and same-origin pages outside `/dashboard` render as text.
  `mark_published` rejects control characters, userinfo and schemes other than HTTP(S),
  sends the parsed `href`, and Studio applies the same rule before enabling approval.

## Alternatives considered

- Topic classifiers and guard models (NeMo Guardrails, Llama Guard, Prompt Guard,
  Guardrails AI) add latency and cost, can require sidecar processes, and can
  reject legitimate work such as drafting a social post about car parts.
  Defer them and make any future guard model opt-in.
- A dual-model architecture such as [CaMeL](https://arxiv.org/abs/2503.18813) is
  deferred until web fetch or event-driven runs introduce a stronger need for
  isolating external content.

## Consequences

- Phase 2 follows organization-provided models. Add runtime settings in Studio, API,
  MCP and CLI for `scopeMode` (`off`, `standard`, `strict`), bounded
  `customInstructions` after core rules, `requireDraftApproval`, and an optional
  guard model reusing an existing connection. Add per-member daily message and
  token quotas and an Assistant usage and approval audit trail.
- Phase 3 adds a quarantined summarizer for fetched external content before that
  content reaches an Assistant with tools.
- The compaction hook calls the model without the task's abort signal or provider
  session id, which the hook API does not expose; an abort waits for that request.
  A declined compaction keeps the full context, so a long conversation can
  reach the model's limit sooner.
- `attach_media` cards list the post's publications from at most five pages of the
  project's recent publications and say so when the list is cut; the attachment only
  changes the shared source, so the list is informational.
- An approval nobody answers closes after one day, and the call ends as not approved. A card
  without a deadline held its conversation for good, since a waiting run refuses new messages.
- A private conversation crosses projects, so Studio says where it moved: the transcript marks
  the message that changed project, before the next one leaves too, and the history names the
  project of a conversation about another one. The label follows the newest message and grants nothing.
- A transcript is its person's own copy. Losing access to a project closes every tool on it at
  once, but does not erase what the Assistant already told that person: they read it, and can
  still read it above. Shared conversations keep the stricter rule of SPEC-021.
