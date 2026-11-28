<!-- cspell:ignore trycompai Openpost earendil Zechner nitro Ollama openrouter mariozechner waivable qwen netzlabor -->

# Agentic experiences in open-source products, and the libraries behind them

Date: 2026-11-20. Scope: ISSUE-211, after the owner's direction that the provider, model and
authentication layer should come from a maintained package suite, and that we learn first
from products that already ship the experience. Builds on the
[2026-11-18 survey](2026-11-18-ai-agent-survey.md). Sources read: the repositories at their
default branch on 2026-11-20 (shallow clones), npm metadata, and measurements on Bun 1.4.4.

## 1. What the products do

|                          | Twenty CRM                                                                                                                | trycompai/crm                                                                                                                                                                                             | Postiz                                                                                                                             | Openpost                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Experience               | Chat in the app, workflow agent nodes, event triggers                                                                     | An "Agent" tab on every contact, company and deal; the agent also works alone on a queue                                                                                                                  | Chat in the app, plus a separate MCP and CLI                                                                                       | No built-in agent: AI writing aids (ideas, adaptation, alt text) and external agents over MCP |
| Agent loop               | Vercel AI SDK `ai` 7.0.126 with its own step loop                                                                         | `eve` 0.69 (Vercel, Apache-2.0), a separate durable agent server built on nitro                                                                                                                           | Mastra `@mastra/core` 1.67 `Agent`                                                                                                 | None (Go server, OpenAI Go SDK for single calls)                                              |
| Providers                | `@ai-sdk/*` for OpenAI, Anthropic, Google, Mistral, xAI, Bedrock, Azure, OpenAI-compatible; own JSON catalog synced daily | Vercel AI Gateway only (model strings such as `zai/glm-5.2-fast`), no provider SDK                                                                                                                        | `@ai-sdk/openai` with a hard-coded model and one `OPENAI_API_KEY`; users ask for other providers and base URLs (#1074, #498, #256) | OpenRouter, or any OpenAI-compatible base URL, by environment variables                       |
| Who configures           | Installation administrator (admin panel and variables)                                                                    | Environment, plus one key in Settings                                                                                                                                                                     | Environment                                                                                                                        | Environment                                                                                   |
| Tools                    | Generated from workspace metadata, loaded lazily through `learn_tools` / `execute_tool` meta-tools                        | 18 authored tools as files, 4 skills as markdown                                                                                                                                                          | About 25 hand-written tools                                                                                                        | n/a                                                                                           |
| Permissions and approval | Runs under the signed-in user's role; triggers under a dedicated agent role                                               | Each tool declares an approval rule: denied when unattended, "user approval" otherwise, bypass mode per user                                                                                              | Mastra defaults                                                                                                                    | n/a                                                                                           |
| Conversations            | Database, with Redis buffers for stream catch-up                                                                          | eve's durable session store; the app keeps a handle and an event archive                                                                                                                                  | Mastra memory in PostgreSQL                                                                                                        | n/a                                                                                           |
| Extra services           | Redis and BullMQ workers                                                                                                  | A second deployment for the agent, a sandbox service, the Vercel AI Gateway                                                                                                                               | Mastra storage on the same PostgreSQL                                                                                              | n/a                                                                                           |
| UI                       | Custom React chat over GraphQL server-sent events                                                                         | Custom panel on eve's React hooks; `docs/agent-panel.md` lists hard-won rules (keep the stream mounted when the tab is hidden, resume from a snapshot, fall back to an archive when the agent is offline) | CopilotKit 1.72 components                                                                                                         | n/a                                                                                           |

Lessons:

1. **Nobody in our category offers bring-your-own-key across providers, local models and
   subscriptions in an embedded agent.** Postiz hard-codes one OpenAI model, Openpost only
   generates text through one gateway. This is a real opening for Postdot.
2. **Context beats a generic chat window.** The crm's agent lives on the record it is about;
   Twenty's chat knows the current object. A panel that knows the current project, post
   and publication matches this.
3. **Approval is declared per tool**, not decided by the model: crm denies sensitive writes
   when no person is there and asks the person otherwise. Postdot's MCP catalog already
   carries `confirm` and `destructive` on every operation.
4. **Durable chat is where products spend their effort**: resuming a stream after a reload,
   keeping it alive when the panel is hidden, an offline fallback. Twenty uses Redis, crm a
   second server. Postdot must do it in one process, so the design should start simple:
   conversations stored per turn in the database, a stream that can be reattached, no
   promise of surviving a restart mid-answer.
5. **Hand-written tools stay few and sharp** (crm: 18, Postiz: 25); Twenty generates them
   and loads them lazily. Postdot has 150 generated tools: a curated core set plus the
   meta-tools pattern is the safe middle.

## 2. Libraries for the provider, model and authentication layer

Bundle and memory measured on Bun 1.4.4 with `bun build --target bun --minify`, then a
cold import (Bun alone: 14 MB resident).

|                                   | Vercel AI SDK                                                                 | TanStack AI                                | pi (`@earendil-works/pi-ai` + `pi-agent-core`)                                                                                                                                                                                                         | Mastra                                             |
| --------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| Version, licence, activity        | `ai` 7.0.177, Apache-2.0, release 2026-11-18                                  | 1.8.0, MIT, release 2026-11-20             | 1.6.0, MIT, repository pushed 2026-11-20, about 123k stars                                                                                                                                                                                             | 1.85.0, Apache-2.0 core, release 2026-11-20        |
| Measured set                      | `ai` + OpenAI, Anthropic, OpenAI-compatible providers                         | core + OpenAI and Anthropic adapters       | core, agent loop, OpenAI, Anthropic, Google, OpenRouter, logins                                                                                                                                                                                        | `Agent` only                                       |
| Minified / gzip                   | 873 KB / 221 KB                                                               | 1,268 KB / 308 KB                          | 1,828 KB / 381 KB                                                                                                                                                                                                                                      | 6,560 KB / 1,662 KB                                |
| Resident after import             | 36 MB                                                                         | 32 MB                                      | 43 MB                                                                                                                                                                                                                                                  | 88 MB                                              |
| API keys, base URLs, local models | Yes (`@ai-sdk/openai-compatible` for Ollama, LM Studio, vLLM)                 | Yes (`keyedAdapter`)                       | Yes (about 30 providers, OpenAI-compatible "completions" API for local servers)                                                                                                                                                                        | Yes (model router)                                 |
| Subscription and OAuth logins     | No (community providers only)                                                 | No                                         | **Yes**: ChatGPT plan through OpenAI's official "Sign in with ChatGPT" flow (`dynamic_agent_client`, PKCE, paste-the-callback mode for servers), OpenRouter OAuth, GitHub Copilot, xAI; also Codex and Claude logins that reuse those CLIs' client IDs | No                                                 |
| Credentials                       | App code                                                                      | App code                                   | Injectable `CredentialStore` (refresh serialized per provider): Postdot can persist it encrypted in its database                                                                                                                                       | Environment or code                                |
| Model catalog                     | Gateway catalog (hosted) or app list                                          | App list                                   | Bundled catalog with context windows and costs, plus discovery                                                                                                                                                                                         | models.dev router                                  |
| Agent loop                        | `streamText` with tools and stop conditions, `ToolLoopAgent`, `needsApproval` | `chat` with tools, approvals, AG-UI events | `Agent`: tool loop, `beforeToolCall` (block with a reason), `afterToolCall`, steering and follow-up queues, events                                                                                                                                     | Full framework: memory, workflows, storage, server |
| React UI                          | `@ai-sdk/react` `useChat`, the most used                                      | `@tanstack/ai-react`                       | None for React (events to stream ourselves)                                                                                                                                                                                                            | Client SDK, or CopilotKit and AG-UI                |
| Fit with one Bun process          | Good                                                                          | Good                                       | Good (verified: tool loop and a blocked risky tool ran on Bun with the built-in fake provider, first try)                                                                                                                                              | Poor: heavy, brings its own storage and server     |

Not retained: **eve** (a separate durable agent server, meant for Vercel and the AI
Gateway), **CopilotKit** (GraphQL runtime next to the app), **OpenAI Agents SDK**
(OpenAI-first), **LangGraph** (heavy for one panel).

### Caveats on pi

- Its Claude and Codex logins borrow the official CLIs' OAuth client IDs. Postdot would
  enable only routes a provider documents for third-party apps: API keys everywhere, the
  ChatGPT plan through the official flow, OpenRouter OAuth. The provider list is ours to
  filter.
- The API moves fast: `@mariozechner/pi-ai` 0.73 became `@earendil-works/pi-ai` 1.6 in
  six months, and the durable harness is marked experimental. Pin exact versions and keep
  it behind one Postdot module.
- No React UI: Postdot streams the agent's events itself (server-sent events, as the
  project event stream already does) and renders its own panel.

## 3. What Postdot already has

| Need                | Already in Postdot                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tools               | About 150 MCP tools generated from OpenAPI, with guidance, schemas and capability checks (`apps/api/src/modules/mcp/`). Needs an in-process executor instead of the internal HTTP dispatch |
| Permissions         | API key capabilities and project roles (`api-key-permissions.ts`): the assistant acts as the signed-in person                                                                              |
| Approval            | `confirm` and `destructive` on every tool, non-waivable for dispatch: maps directly to `beforeToolCall` or `needsApproval`                                                                 |
| Secrets             | AES-256-GCM secret cipher with per-record binding: stores keys and OAuth tokens                                                                                                            |
| Streaming to Studio | Server-sent events for project changes                                                                                                                                                     |
| Triggers later      | Scheduler, event journal, webhooks                                                                                                                                                         |
| Runtime settings    | The pattern used for SMTP and single sign-on: Studio, API, MCP and CLI                                                                                                                     |

## 4. Candidate architectures

**A. pi for models and the loop, Postdot for the rest (recommended to prototype first).**
`pi-ai` for providers, keys, the ChatGPT plan and the model catalog; `pi-agent-core` for
the loop; tools from the MCP catalog run in process; `beforeToolCall` turns `confirm`
tools into approval cards; conversations in two tables; events streamed to a Studio panel
over server-sent events; credentials in an encrypted `CredentialStore`. Gains: the widest
provider and subscription coverage from one maintained package, light loop, no extra
service. Costs: our own chat panel and stream protocol (about two to three days), and API
churn behind a pinned adapter.

**B. Vercel AI SDK end to end.** `ai` and `@ai-sdk/*` providers on the server,
`@ai-sdk/react` `useChat` in Studio, `needsApproval` for `confirm` tools. Gains: the most
used stack (Twenty, crm's tools), the smallest bundle, a ready chat hook and message
protocol. Costs: subscriptions and logins are ours to build (the ChatGPT plan flow alone
is a few days), and the provider list is ours to curate.

A hybrid (pi for providers, AI SDK for the UI protocol) is possible through a custom AI SDK
provider wrapping pi, but adds a translation layer; worth it only if the panel built for A
proves costly.

## 5. Next steps

1. A one-day spike of A behind a flag: one real provider (OpenAI-compatible, tested against
   a local Ollama), five read tools and one `confirm` tool from the MCP catalog, approval
   card, streamed panel. Measure memory under a real conversation.
2. The same spike's provider layer swapped to B for comparison, if A shows friction.
3. Then rewrite SPEC-018 with the chosen stack and the owner's decisions (who configures
   providers, panel placement, history retention).

## 6. Hands-on with pi (2026-11-20, second pass)

Run on Bun 1.4.4 against a local Ollama (`qwen3:1.7b`, CPU) and pi 1.6.0. Scripts kept out of
the repository; results below.

| Check                                 | Result                                                                                                                                                                                                          | Consequence for Postdot                                                                                                                                                         |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server environment                    | By default a provider resolves `OPENAI_API_KEY` and other variables from the server's environment, and files such as AWS profiles                                                                               | Inject a closed `AuthContext` (verified: nothing resolves), so a person never uses a key they did not enter                                                                     |
| One credential per provider per store | By design                                                                                                                                                                                                       | One `Models` collection per person and request: 0.013 ms and about 16 KB each, measured over 1,000                                                                              |
| Request identity                      | Default `User-Agent` is `pi/<version>`                                                                                                                                                                          | Override to `Postdot/<version>` (verified on the wire)                                                                                                                          |
| ChatGPT sign-in                       | URL built locally with `agentName` "Postdot" and an installation UUID; the flow always opens a callback server on 127.0.0.1:1455 inside the process; a second sign-in at the same time fails with "port in use" | Serialize sign-ins per installation, or own the 100-line paste-only flow. The token exchange needs a real ChatGPT account and was not run                                       |
| Keyless local server                  | The documented `auth: {}` fails with "No API key"                                                                                                                                                               | Send a placeholder key for Ollama and similar servers                                                                                                                           |
| Real model, tool loop                 | Works: tool call, approval, execution, answer in 16 s on CPU                                                                                                                                                    | The 1.7B model invented a publication id instead of listing first: tools must validate, and approval cards show what Postdot resolved, not the model's arguments                |
| Streaming size                        | Each `message_update` event carries the whole partial message: 454 KB of events for one short answer; the deltas alone are 3.5 KB                                                                               | Postdot forwards deltas only over server-sent events                                                                                                                            |
| Approval that waits                   | `beforeToolCall` can await a click; the run then lives in memory                                                                                                                                                | A restart loses the waiting run. Prefer: store the pending approval, end the run, execute the approved tool from Postdot and continue the conversation (to verify in the spike) |
| Restart and resume                    | The transcript is plain JSON (3 KB for a tool turn); a new `Agent` resumes from it; a call left without result is sent as "No result provided", which the model misread                                         | Postdot writes an explicit result ("not done: interrupted") for any call left open                                                                                              |
| Abort                                 | Stops in place, `stopReason: "aborted"`, partial text kept                                                                                                                                                      | Maps to a Stop button                                                                                                                                                           |
| Memory                                | +20 MB on the first real conversation (the OpenAI client loads lazily)                                                                                                                                          | Within budget, zero while the assistant is off                                                                                                                                  |

**Redis.** Products use it for three things: replaying a stream to a client that reconnects,
fanning events out across replicas, and job queues. In one process an in-memory buffer per
running answer covers the first; Postdot's `InstanceCoordination` (in-process, or PostgreSQL
`LISTEN/NOTIFY` with an advisory-lock leader, ADR-097) already covers the second and its
scheduler the third. No experiment needed Redis. If a later need appears, it would be a third
`InstanceCoordination` implementation for signals, never a second home for durable state.

## 7. Durable sessions and resource use (pi-durable)

The owner's concern: long contexts (100k tokens and more), several sessions at once,
history, resuming, and limits an administrator sets from the capacity they allocate. The
fewer of these Postdot writes itself, the better.

**`@earendil-works/pi-durable` 1.6.0** (MIT, same repository as pi-ai) covers most of it:
conversations, model turns and tool calls committed to storage before they are shown;
resume after a crash, with a retry budget and a crash-loop limit; tools and hooks that park
on a signal or a deadline without holding a process (an approval card is a parked
`beforeTool` hook); automatic compaction with per-model and per-conversation settings,
the full history kept in storage; follow-up and steering queues for a busy conversation;
idempotent submissions (`requestId`); per-conversation token and cost totals; turn limits;
a `tool_search` extension for large tool sets; idle conversations unloaded from memory
(`contextRetentionMs`); OpenTelemetry-compatible spans without message content. Storage:
memory, SQLite (`node:sqlite`, works on Bun) with a table prefix, JSONL, and a conformance
suite for custom backends.

Measured on Bun 1.4.4 with the fake provider (the model's own cost is the provider's):

| Check                                                        | Result                                                                                                                                          |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Approval across a restart                                    | The tool parked on a signal, the process closed, a new process opened the same SQLite file, the signal was delivered, the tool ran exactly once |
| 20 conversations of about 100k tokens                        | Built in 0.7 s; +80 MB resident; 13.7 MB on disk                                                                                                |
| 50 conversations of about 100k tokens, all answering at once | 0.07 s of Postdot time; +140 MB at the peak; +62 MB once idle conversations unloaded; 27.6 MB on disk (about 0.5 MB per conversation)           |
| Automatic compaction, 32k-token model                        | Requests stayed between 4k and 27k tokens over 15 turns of 4k; two summaries made on their own; all 34 entries kept in storage                  |

What this means: a conversation costs Postdot about 2 to 3 MB while it runs and almost
nothing once idle; the CPU work is serialization, small next to waiting for the model. No
worker processes are needed for this load. Local models are the real memory cost, and they
run in the person's Ollama, not in Postdot.

Limits Postdot would expose (settings in Studio, API, MCP and CLI): conversations running at
once (admission before `submit`), context budget per model (compaction thresholds, or a
smaller window than the model's), turns per answer and answer time (`maxTurns`,
`stream.timeoutMs`), and history retention.

**Risks.**

- Marked experimental: 21 releases in two months, breaking API changes in most minor
  releases, and a database written by a newer version is not meant for an older one. Pin
  exact versions, keep it behind one Postdot module, upgrade deliberately with its tests.
- Its own tables, outside Postdot's portable migrations.
- PostgreSQL: only a community backend (`@netzlabor/pi-durable-postgres` 0.2.0). Options:
  write Postdot's own backend against the conformance suite, or keep the assistant's
  storage in a SQLite file in the data directory on every installation.
- One process writes a storage at a time: with several replicas, only the leader runs the
  assistant, as for the other background runtimes.
- Deleting a conversation for retention needs checking.

`pi-web-ui` (Lit components, keys stored in the browser, version 0.75 behind the rest) does
not fit Studio.

## 8. Spike in Postdot (AI-708)

A prototype, now the base of branch `feat/assistant`, wires pi-durable into the API and a side panel into
Studio; details in the [AI-708 worklog](../worklogs/2026-11-20-AI-708.md). What it settled:

- The architecture holds in one process: per-person harnesses on SQLite files, Postdot's MCP
  tools dispatched in process with the person's access, approval cards that survive restarts,
  deltas streamed over server-sent events, Stop.
- Cost: 0.9 MB of bundle, 6 MB resident while unused (loading it as a separate chunk would
  remove that), about 25 MB once people use it.
- The weak point is the tool layer, not the harness: program-shaped schemas defeat small
  models. A specialized assistant needs its own short list of tools with plain inputs, built
  on the same API and checks.
