<!-- cspell:ignore Ollama earendil -->

# SPEC-018 An assistant in Studio

Status: accepted, 2026-11-20; steps 1 and 2 shipped in 0.1.0-alpha.10 (AI-709, AI-710); step 3 (Sign in with ChatGPT), step 4 (event-driven runs) and image generation remain open ([ADR-104](../decisions/ADR-104-assistant-in-studio.md), [SPEC-019](SPEC-019-assistant-workspace.md)). Owner: Product. Source: ISSUE-211, ISSUE-210.

## Problem

Postdot can be driven by an agent from outside (MCP with about 150 tools, REST API, CLI, n8n,
webhooks), but a person who wants to say "cancel the newsletter post and move the webinar to
Monday" must install and wire an external client. The owner wants a conversation inside Studio,
in the person's language, acting within that person's access, and later started by events.

Postdot is not a general agent harness. It is a specialized one: no shell, no files, only
Postdot's own actions, chosen and shaped for this product.

## Constraints

1. **One process, optional.** Nothing to deploy beside Postdot. Without a configured model the
   assistant cannot run conversations or incur model costs. Studio still offers the Assistant
   workspace with setup guidance (ISSUE-232).
2. **Packages over our own layer.** Providers, models, logins, the tool loop, durable
   conversations, compaction and resume come from maintained packages; Postdot writes the tools,
   permissions, approvals, settings and panel.
3. **The person's access, nothing more.** The assistant acts as the signed-in person through the
   same API checks as MCP. Server environment keys are never used for a person's requests.
4. **Risky actions need a click.** Changing delivery, deleting or sharing waits on an approval
   card; the model cannot waive it.
5. **Runtime settings.** Providers, keys and limits are set in Studio, the API, MCP and the CLI,
   encrypted with the existing secret cipher. Environment variables only seed them.
6. **Bounded resources.** The administrator sets the conversations running at once, the context
   budget, tool rounds per answer, answer time and history retention.
7. **Providers' terms.** Only routes a provider documents for third-party apps.

## Stack (decided by the study and the spike)

- **`@earendil-works/pi-ai`** for providers (about 30, API keys, OpenAI-compatible local servers,
  the ChatGPT plan through OpenAI's official sign-in, OpenRouter login), with a closed
  `AuthContext`, a Postdot `User-Agent`, and credentials in Postdot's encrypted store.
- **`@earendil-works/pi-durable`** for conversations: committed before shown, resume after a
  crash, approvals parked without holding a process, automatic compaction, follow-up queues,
  turn limits, usage totals.
- **Pinned exact versions behind one module** (`apps/api/src/modules/assistant`), upgraded
  deliberately: pi-durable is marked experimental and changes its API often.
- **One SQLite file per person** in the data directory: isolation, simple deletion (pi-durable
  has no delete), idle harnesses closed. With several replicas, the assistant runs on the
  leader; PostgreSQL installations still need a writable data directory for these files, or a
  Postdot storage backend for pi-durable later.

## Proposal

**Step 1. The assistant with your own provider.** Side panel from the Studio header, aware of
the current project. Providers set by an administrator in Settings (and the API, MCP, CLI):
OpenAI-compatible (Ollama, LM Studio, vLLM, OpenRouter, OpenAI), Anthropic, Gemini. Limits in
the same settings. Tool calls use a stored, encrypted per-person credential, so a run resumed
after a restart can still act. Loaded as a separate chunk so an unused assistant costs nothing.
Docs, API reference, MCP and CLI aligned. Estimate: 6 to 8 days from the spike.

**Step 2. Tools made for the assistant.** A short list (about 15) with plain inputs: ISO times
in the project's time zone, names resolved by Postdot ("the newsletter post"), results trimmed
to what a model needs, each declaring whether it needs approval. Built on the same API and
checks as MCP. Measured with a small local model and a hosted one. Estimate: 4 to 6 days.

**Step 3. Sign in with ChatGPT.** Per person, paste-the-address flow, one sign-in at a time per
installation (pi's flow opens a fixed local port). After OpenAI confirms a self-hosted
multi-person installation qualifies, or one person per installation until then. Estimate: 2 to
3 days.

**Later brick. Images.** An image model (configured like the chat provider) that the assistant
calls through a tool; generated images land in the media library and follow its rules. Valuable
for social publishing, not needed for the first release.

**Step 4. Event-driven runs (ISSUE-210).** Drafts and notifications only, under a role chosen
with the rule, never triggered by the assistant's own events, daily caps. Estimate: 4 to 6 days.

## Decisions (owner, 2026-11-20: recommendations taken)

1. **Who sets providers.** (a) An administrator for the installation; each person may add their
   own key or ChatGPT sign-in later (recommended). (b) Administrator only. (c) Each person only.
2. **Conversations.** (a) One running conversation per person, clearable, kept until deleted or
   past the retention set by the administrator, default 90 days (recommended). (b) Several named
   conversations per person from the start.
3. **Order.** (a) Steps 1 and 2 together, since step 1 alone disappoints with small models
   (recommended). (b) Step 1 first, step 2 after use. (c) Step 3 before step 2.
4. **Product scope.** The root `AGENT.md` says Postdot is not "an embedded AI content
   generator". The assistant changes that: record it in a decision (recommended), naming what
   stays out (publishing without approval, hosted service). Owner: images are a later brick,
   not excluded.

## Evaluation

Results from very small local models (1.7B in the spike) say nothing about quality. Tools and
prompts are evaluated with capable models: free models through OpenRouter supplied by the owner,
and at most 7B models locally (the owner's RTX 3070). Day-to-day use targets models served
through an OpenAI- or Anthropic-compatible API.

## Not in scope

A hosted Postdot service, model fine-tuning, live voice conversations (composer dictation added in SPEC-019 / AI-725), autonomous publishing without approval, a
shell or file tools, agent marketplaces.
