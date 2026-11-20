<!-- cspell:ignore Ollama -->

# SPEC-018 An assistant in Studio

Status: to revise (owner, 2026-11-20): subscriptions are a plus, not the core; study existing products and libraries first, see ISSUE-211. Owner: Product. Source: ISSUE-211, ISSUE-210.
Research: [AI agent survey](../reviews/2026-11-18-ai-agent-survey.md), plus the checks below.

## Problem

Postdot can already be driven by an agent from outside: MCP endpoint with about 150 tools,
REST API, CLI, n8n node, webhooks. A person who wants to say "draft a thread about our
release for Mastodon and Bluesky, schedule it Tuesday morning" must still install and wire
an external client. The owner wants a chat inside Studio, in the person's language, that
acts within that person's permissions, and later reacts to events.

The audience shapes everything: one person or a small team running their own installation,
who usually pays for an AI subscription (ChatGPT, Claude) rather than metered API usage.

## Constraints

1. **One process.** Postdot is a single Bun service with SQLite or PostgreSQL, no broker,
   no sidecar. The assistant runs inside it or in the browser, nothing else to deploy.
2. **Small footprint.** Idle memory target 150 MiB, API bundle budget 15 MiB. The agent
   library must be light and cost nothing when the assistant is off.
3. **No new permission system.** The assistant acts as the signed-in person, with exactly
   their projects and roles, through the same tool catalog and checks as MCP.
4. **Risky actions need a human.** Tools marked `confirm` (scheduling, publishing,
   deleting, sharing) stop and show an approval card; nothing is published without a click.
5. **Settings at runtime.** Providers and keys are set in Studio, the API, MCP and the CLI,
   encrypted with the existing secret cipher, never echoed back.
6. **No shell next to the secrets.** Postdot never runs a coding CLI (Claude Code, Codex,
   Gemini CLI) in its container: a prompt injection in a comment or a feed could read the
   database and encryption keys.
7. **Providers' terms.** Every way of using a subscription must be one the provider
   documents for this kind of app.

## Findings (checked 2026-11-20)

**Using a subscription is possible for two providers, through documented routes.**

- **ChatGPT plans, "Sign in with ChatGPT".** OpenAI documents plan usage "for open-source
  and locally hosted apps", including an open-source app on the person's own server
  ("self-hosted VMs" page). Requests go to the regular Responses API with `store: false`
  and `stream: true`; function tools are supported; hosted tools (file search, code
  interpreter, hosted MCP) are not. The OAuth client is registered dynamically per person,
  with PKCE and no client secret. The callback must be `http://127.0.0.1:<port>`, which
  reaches the browser's computer, not the server: Studio can ask the person to paste the
  address their browser lands on, and the server finishes the exchange and keeps the
  tokens (allowed: "protected local or self-hosted runtime storage"). Plus users share
  their five-hour limit with every app. Still a preview; "paid or remotely hosted" apps
  go through an interest form. A multi-person installation where each person signs in
  with their own plan is the point to confirm with OpenAI before building.
- **Claude plans.** Since October 2026, Max plans include monthly API credits (about $100
  or $200) and Team plans pooled credits, used through an ordinary API key from the linked
  Console organization. For Postdot this is plain "bring your own Anthropic key", and a Max
  subscriber pays nothing extra. Signing in with a Claude plan inside a third-party app is
  not offered; reports conflict, so Postdot does not attempt it.
- **Gemini.** Consumer subscriptions are closed to third-party apps; a Gemini API key works
  as bring-your-own-key.
- **Local models.** Ollama, LM Studio and vLLM speak the OpenAI-compatible protocol; one
  adapter covers them and OpenRouter or LiteLLM.

**Library.** The Vercel AI SDK (Apache-2.0, about 135 KB gzip for the core, runs on Bun)
covers OpenAI Responses, Anthropic, Gemini and OpenAI-compatible providers, tool loops and
approval pauses, with a React chat hook. A custom fetch lets the ChatGPT-plan route reuse
the OpenAI provider with the person's tokens. TanStack AI is the runner-up.

**Tools.** The MCP catalog already holds names, guidance, JSON schemas, capability checks
and `confirm` rules. An in-process executor shared by MCP and the assistant avoids an
HTTP loop. Small local models choke on 150 schemas: the assistant starts with a short core
set and two meta-tools (`search_tools`, `use_tool`), as Twenty does.

## Proposal: three steps, each useful alone

**Step 1. Assistant, bring your own key (the light version).** A side panel in Studio,
opened from anywhere, that knows the current project and page. Providers: OpenAI-compatible
(OpenAI, OpenRouter, Ollama, LM Studio), Anthropic, Gemini, configured by an administrator
for the installation, optionally by each person for themselves. Tools from the shared
catalog under the person's own permissions; approval cards for `confirm` tools; replies
streamed over the existing HTTP stack. Conversations stored in two tables, kept per person,
deletable. Limits: steps per turn, tool output size, run time, and a usage log per person
and model, shown in Settings. Off until a provider is configured: no route, no cost.
Estimate: 6 to 9 days, including Studio, docs and tests against a fake provider.

**Step 2. Sign in with ChatGPT.** A provider option "Use my ChatGPT plan" per person, with
the paste-the-address flow, token refresh on the server, and clear errors when the plan's
limit is reached. Built only after OpenAI confirms that a self-hosted multi-person
installation qualifies, or limited to one person per installation until then.
Estimate: 2 to 3 days.

**Step 3. Event-driven runs (ISSUE-210 follow-up).** "When a publication fails, propose a
fix"; "when a manual publication is due, draft the text for the platform". Runs on the
existing scheduler, under a role chosen when the rule is created, with no publishing,
deleting or sharing: they create drafts and notifications for a person to approve. Events
caused by the assistant never trigger it again. Daily caps per rule.
Estimate: 4 to 6 days, after step 1 has been used for a while.

**Not proposed:** running Claude Code, Codex or Gemini CLI on the server (constraint 6 and
terms). The documented way to use those subscriptions stays the person's own CLI connected
to Postdot's MCP endpoint, which the docs explain.

## Decisions for the owner

1. **Scope now.** (a) Step 1, then step 2 once OpenAI's answer is in (recommended).
   (b) Step 2 first, since subscriptions are the audience's main case. (c) Steps 1 and 3
   together.
2. **Who configures providers.** (a) Administrator for the installation, and each person
   may add their own key or ChatGPT sign-in (recommended). (b) Administrator only.
   (c) Each person only.
3. **Where the panel lives.** (a) A side panel available on every page, aware of the
   current project and publication (recommended). (b) A separate "Assistant" page.
4. **Conversation history.** (a) Kept per person until deleted, with a retention setting
   (recommended). (b) Not kept after the panel closes.
5. **Asking OpenAI.** Contacting OpenAI (interest form) is outward-facing and needs your
   go-ahead and your account: (a) you fill it in, (b) we build step 2 for one person per
   installation and ask later.

## Not in scope

A hosted Postdot service, model fine-tuning, voice, image generation, autonomous
publishing without approval, and agent marketplaces.
