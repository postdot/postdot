<!-- cspell:ignore earendil -->

# ADR-104: An assistant in Studio

- Status: accepted
- Accepted by: owner, 2026-11-20 (took the recommendations on SPEC-018 decisions 1 to 4)
- Scope: product scope in root `AGENT.md`; `apps/api` assistant module; Studio assistant panel
- Provenance: ISSUE-211; [agentic products study](../reviews/2026-11-20-agentic-products-study.md); AI-708 spike
- Related specs: [SPEC-018](../specs/SPEC-018-assistant-in-studio.md), [SPEC-019](../specs/SPEC-019-assistant-workspace.md)
- Supersedes: the clause in root `AGENT.md` that Postdot does not act as an embedded AI content generator

## Context

Postdot was scoped as an orchestrator that external agents drive (MCP, API, CLI, n8n). The owner
wants a conversation inside Studio that acts within the person's access. The study and the spike
showed it fits one process with maintained packages, at a measured cost.

## Decision

1. Postdot includes an optional assistant. It does not exist until an administrator configures a
   model provider: no route, no memory, no cost.
2. It is a specialized harness: only Postdot's own actions, through the same API checks as MCP,
   as the signed-in person. No shell, no files, no other tools.
3. Actions that change delivery, delete or share wait for the person's approval. Nothing is
   published without a click.
4. Providers are set by an administrator for the installation; a person may add their own key or
   ChatGPT sign-in later. Server environment keys never serve a person's request.
5. One conversation per person, clearable, kept until deleted or past the administrator's
   retention, 90 days by default. Amended 2026-11-27 by
   [SPEC-019](../specs/SPEC-019-assistant-workspace.md): several conversations per person, each
   with its own model from a list the administrator enables.
6. Providers and conversations come from `@earendil-works/pi-ai` and `@earendil-works/pi-durable`,
   pinned and wrapped in one module. Steps 1 (assistant with an administrator's provider) and 2
   (tools made for the assistant) ship together.

## Alternatives considered

- Vercel AI SDK end to end: smaller, but logins and durable conversations would be ours to build.
- Mastra: heavy, its own storage and server, commercial direction.
- Running coding CLIs (Claude Code, Codex) on the server: a shell next to the secrets, and the
  providers' terms.

## Consequences

- Out of scope: publishing without approval, a hosted Postdot service, model fine-tuning, live
  voice conversations (composer dictation via an administrator-enabled transcription model was
  added in [SPEC-019](../specs/SPEC-019-assistant-workspace.md) / AI-725), agent marketplaces.
- Images matter for social publishing and are a later brick (owner, 2026-11-20): an image model
  the assistant calls through a tool, configured like the chat provider, its results landing in
  the media library. Not part of steps 1 and 2.
- pi-durable is experimental: upgrades are deliberate tasks with their tests.
- Results from very small local models (under about 7B) are not evidence of the assistant's
  quality; evaluation uses capable models through OpenRouter or another compatible API.
