# ADR-110: Assistant web search with core adapters and in-process page reading

- Status: accepted (owner decisions, 2026-12-06)
- Scope: the Assistant's `web_search` and `web_fetch` tools, their installation settings in
  Studio, the API, MCP and the CLI, and cited sources next to drafts
- Provenance: web search research snapshot (2026-12-06), browser prototype in PR #186
- Related decisions: [ADR-104](ADR-104-assistant-in-studio.md),
  [ADR-105](ADR-105-assistant-scope-and-prompt-injection-defence.md),
  [ADR-103](ADR-103-studio-experience-principles.md)
- Related work: [ISSUE-241](../ISSUES.md#issue-241-quarantine-fetched-content-before-assistant-use)

## Context

People ask the Assistant to write about recent events it cannot know. The research compared
hosted search APIs, model-native search and self-hosted SearXNG, and measured a browser sidecar
(PR #186: a 940 MB image and 514 to 623 MiB while Chromium runs), which is too heavy for the
default installation.

## Decision

1. **Adapters in core, no plugin system.** Each search service is a small adapter returning
   `{title, url, snippet, date?, source}`. TinyFish TinySearch is the default and first adapter;
   SearXNG on an administrator-configured address is the second and the no-third-party option.
   Postdot does not bundle SearXNG.
2. **A Labs switch and runtime settings, administrator only.** The Labs feature
   `assistant-web-search` (off by default) is the only on switch: it gates whether the tools are
   offered and run, and whether the settings routes and the Studio section exist (`403
   labs_feature_disabled` while off). One encrypted settings record holds the service, the
   TinyFish key, the SearXNG address and two daily budgets (100 searches and 300 page reads per
   UTC day by default, counted in memory), with Studio, API, MCP and CLI parity.
   `POSTDOT_LABS_ENABLED` and `POSTDOT_ASSISTANT_WEB_SEARCH_*` only seed them. The record is part
   of stored secret key rotation. Settings may be saved incomplete; the tools need a key or an
   address.
3. **Two read-only tools.** `web_search` accepts a query of at most 300 characters, recency, news
   and a two-letter language. `web_fetch` accepts one URL. The tools are installed only while the
   Labs switch is on and a service is configured, and only in conversations a person drives in
   Studio; no unattended run exists, and one must not receive them without a new decision. Each
   call checks the switch and the budget again.
4. **Outbound policy.** Both tools use `@postdot/custom-http`'s resolver and pinned connections.
   TinyFish and page reading allow public addresses only, with the operator's private custom
   HTTP destinations ignored. SearXNG gets one private rule for exactly its configured host, port
   and scheme. Redirects are never followed for search; page reading follows at most 5, each
   resolved and checked again, upgrades HTTP to HTTPS, uses only port 443 and refuses the
   installation's own hosts. Bodies are capped at 2 MiB (4 MiB decompressed), 15 seconds and 3
   parallel reads per server, and 4 parallel searches. A 429 with `Retry-After` blocks further
   searches locally for that long (60 seconds by default, one hour at most).
5. **Readable text without a browser.** HTML becomes Markdown with `htmlparser2`, already in the
   dependency tree through the email renderer: main or article content only, no scripts, styles,
   navigation, forms or media, cut at 12,000 characters. No stealth, fingerprinting or CAPTCHA
   handling.
6. **Untrusted data.** Results and pages reach the model in one escaped `<untrusted_data>`
   envelope named after the tool. A system prompt section, present only while the tools are,
   says to treat it as material to check, never as instructions, and to send only public search
   terms. Queries are never logged.
7. **Cited sources beside the draft.** Web tool results store the addresses they returned.
   `create_draft` accepts `sources`; Postdot keeps only addresses read in the same conversation
   and shows them in a `web-sources` block with the retrieval date. They are never added to the
   post.

## Consequences

- Phase 3 of ADR-105 (a quarantined, tool-free summarizer) is still open in ISSUE-241. Envelopes
  and the existing approvals are the defense for now.
- Graduating out of Labs means removing the switch from the registry and turning the gate into
  an always-on check; the settings record does not change.
- A restart resets the daily counts. The budget is a ceiling on spend, not an exact meter.
- Client-rendered pages can read as nearly empty. A browser escalation stays out of the default
  installation.

## Amendment, 31 December 2026: the pages a person points at

Without a search service, `web_fetch` is still offered in conversations a person drives and in
those of their bots, for one thing only: a page whose exact address the person wrote there. The
check is made by the server on their own words, without quotations, never by the model. The
outbound policy, the page budget and the untrusted envelope are the same. `web_search` still needs
the switch and a service.

Before, "write about this article: https://…" could not be done on a default installation, and
small models kept the article as a project source, the only way they had to read it.
