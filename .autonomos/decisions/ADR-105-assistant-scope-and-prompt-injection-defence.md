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
