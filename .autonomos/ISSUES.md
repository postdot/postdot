<!-- cspell:ignore trycompai Openpost -->

# Project Issues

## [ISSUE-021] Validate the central publication loop through real use

- Type: proposal
- Status: open
- Evidence: The repository has deterministic unit, integration, browser, and
  provider tests, but the continuous product direction has not yet been validated
  through a sustained real workflow using multiple destinations and the dashboard,
  API, and CLI together. EVAL-53 established and exercised the safe local
  validation loop; the automatic-provider stage remains gated by an explicit
  destination and action-time approval.
- Impact: Technical foundations can appear complete while the real publication
  manager still requires a parallel tracker or awkward manual workarounds.
- Desired outcome: Postbot periodically exercises and records the complete intended
  publication workflow in realistic use, including automatic and manual channels,
  failures, edits, and recovery, without reintroducing a release-oriented MVP
  boundary.
- Tasks: EVAL-53 (completed; repeat periodically), EVAL-54 (completed), PUB-55 (completed), EVAL-57 (completed; repeat periodically)
- EVAL-54 completed the automatic-provider stage with an operator-approved,
  organization-scoped LinkedIn smoke test. The provider acknowledged the text
  publication, Postbot persisted the successful job and publication outcome, and
  the dashboard displayed the target as published. This issue remains open as
  a recurring validation practice rather than a one-time implementation task.
- EVAL-57 completed the automatic image-provider stage with an operator-approved
  disposable publication. The provider acknowledged the image delivery, Postbot
  persisted the successful media checkpoint and publication outcome, and the
  dashboard displayed the target as published. This remains a recurring
  validation practice rather than a release gate.
- The 2026-09-11 validation completed the same controlled loop with the Bluesky
  provider: the local loopback OAuth flow was accepted on the real provider,
  the project-owned connection was restored, and an automatic text publication
  was acknowledged by Bluesky and displayed as published in the Postbot queue.
  The validation also corrected two provider-boundary defects found during the
  run: the OAuth grant now requests the granular repository/blob permissions
  required for publication, and a revoked credential is reactivated with the
  scopes from a fresh grant instead of being rejected by the uniqueness guard.
  The publication scheduler is explicitly woken after a reschedule so the
  requested run time is applied without waiting for the previous timer.

- Remaining scope (ALPHA-578, 2026-10-24): Recurring real publication-loop validation; retain actual provider/action authorization. Not a missing publisher implementation.

## [ISSUE-127] Recover safely after an abrupt runtime termination

- Type: problem
- Status: accepted
- Evidence: ADR-068 deliberately uses a database-specific sidecar marker and
  fails closed when it remains after forced termination. The operator must
  establish that no Postbot process is using the database and then remove that
  exact marker manually before restarting.
- Impact: A normal host crash or forced stop can turn the next startup into a
  manual recovery procedure, adding friction to the self-hosted operating
  model even though the marker correctly prevents concurrent restore.
- Desired outcome: Runtime exclusion is released after process death while
  restore remains unable to race an active Postbot process. Recovery must not
  depend on marker age or PID checks alone.
- Tasks: OPS-217
- Related issue: ISSUE-026
- Related decision: ADR-068
- Scope note: The current fail-closed behavior is intentional, not a newly
  reproduced regression. OPS-217 is an evaluation task only; changing the lock
  contract requires a separately accepted decision.
- Evaluation (OPS-217, 2026-09-26): A forced-stop experiment on the current
  sidecar confirmed that SIGKILL leaves the marker and blocks restore, while a
  Linux `flock` prototype on the repository's local ext4 filesystem excluded a
  concurrent process and released after SIGKILL. This proves feasibility on this
  Linux host, not Bun integration or cross-platform behavior. The documented
  container is Linux, but the project has no explicit host-platform support
  matrix. Keep the existing contract until the owner chooses whether direct
  Windows/macOS deployment is supported and accepts a platform-tested kernel
  lock implementation; do not use heartbeat expiry or PID-only reclamation as a
  substitute. See the [OPS-217 worklog](archive/runtime-recovery-observability/worklogs/2026-09-26-OPS-217.md).

- Remaining scope (ALPHA-578, 2026-10-24): Choose host-platform support and accept/test a kernel-lock contract before replacing the fail-closed sidecar. OPS-217 evaluated feasibility only; automatic stale-marker removal is not implemented.

## [ISSUE-160] Explore a mobile Postbot client

- Type: proposal
- Status: open
- Priority: later — exploratory, not a first-launch commitment
- Evidence: The owner envisages a future mobile client alongside Studio and machine-facing tools. No dedicated mobile app workspace exists; the responsive website is not a shipped mobile application.
- Impact: Future marketing could overstate availability or a mobile implementation could duplicate domain behavior without a clear user need.
- Desired outcome: Define the mobile audience, high-value workflows, platforms and access boundaries before choosing delivery technology. Keep mobile visibly future-facing until implemented and validated; this issue does not authorize building an app.
- Tasks: none — recorded for triage; no implementation authorized by intake
- Source: owner direction, 2026-10-15; public-site planning captured in
  [public positioning](archive/root-documentation-2026-10-25/source/docs/project/public-positioning.md).

- Remaining scope (ALPHA-578, 2026-10-24): Mobile client remains an exploration proposal, not an alpha release prerequisite.

## [ISSUE-184] Validate the product with sustained real use before widening scope

- Type: problem
- Status: open
- Evidence: SPEC-001 defined a falsifiable hypothesis: one real project uses Postbot as its only publication source of truth for four consecutive weeks, including an automatic and a manual channel. SPEC-005 superseded the release framing with continuous development and did not carry over a validation milestone. No task, issue or worklog records that test being run. In about eight weeks the repository reached roughly 1,000 commits, nine built-in providers, analytics, replies, first comments, approvals, workspaces/groups, an image editor and webcam capture.
- Impact: Scope grows from internal design logic rather than observed demand, and every feature added before real use increases maintenance and later rework. Real friction (onboarding, provider setup, daily workflow) remains unknown.
- Desired outcome: A recorded, time-boxed period of real operation (for example the Postdot launch communication itself) produces evidence that drives prioritization, and an explicit owner decision states how new scope is admitted relative to that evidence.
- Related: ISSUE-181, ISSUE-190
- Tasks: none

- Remaining scope (ALPHA-578, 2026-10-24): Run a time-boxed real project workflow and prioritize from observed friction. This is product validation, not additional provider breadth.

## [ISSUE-198] The post editor fails as a whole when one channel cannot be read

- Type: problem
- Status: open
- Evidence: `loadExistingPost` (`apps/web/src/components/post-composer/load-existing-post.ts`) reads the post, every publication summary page, then every channel's editor state with `Promise.all`. One failed channel read rejects the whole load, so the route shows its error page instead of the editor. The post editor also issues one editor read per channel on every open and every refresh. Seen during UX-683: a test that failed one sibling read made the review action disappear until the load was retried.
- Impact: A transient error on one channel blocks editing every other channel of the post; posts with many channels cost N+2 requests per open and per realtime refresh.
- Desired outcome: A channel that cannot be read shows as unavailable (with retry) on its own tab while the others stay editable; consider a single post-level read for all channel states.
- Source: UX-683 migration, 2026-11-18.
- Tasks: none

## [ISSUE-199] A required media description is not signalled on the thumbnail

- Type: question
- Status: open
- Evidence: Bluesky's channel profile sets `accessibilityTextRequired: true`. Since UX-683 the description sits behind an optional "ALT" badge on the composer thumbnail, which only distinguishes empty and filled. The default description comes from the media library, so most items have one, but an item without it is not marked on the badge.
- Impact: For a channel that requires a description, the person may learn it only from a validation message elsewhere, or not before publishing.
- Desired outcome: Verify what happens today when a Bluesky media item has no description; if it blocks or fails, mark the badge (attention state) on that channel's tab only, without making the field mandatory elsewhere.
- Source: owner review, 2026-11-18.
- Tasks: none

## [ISSUE-200] Opt-in and development-only browser suites rot unnoticed

- Type: problem
- Status: open
- Evidence: `realtime-automatic-acceptance.spec.ts` (needs `POSTDOT_E2E_REALTIME_ACCEPTANCE`), the experience audit (`POSTDOT_EXPERIENCE_AUDIT`) and `editor-experiment.spec.ts` (development builds only) are excluded from the default run. During UX-683 all three had fallen behind the product: stale selectors, an obsolete menu locator, a contrast check measured mid-transition. Running the realtime acceptance found a real bug (a channel published elsewhere stayed editable under unsaved text).
- Impact: The suites that cover the riskiest paths give false confidence and find bugs late.
- Desired outcome: Run them on a schedule or as a release gate (see ADR-093 acceptance), with their results recorded in the release worklog.
- Source: UX-683, 2026-11-18.
- Tasks: none

## [ISSUE-201] Text rendered outside a language subscription stays in English

- Type: problem
- Status: open
- Evidence: Non-English catalogs load lazily (ISSUE-193). A component that renders messages without `useLanguage()` and has no subscribed ancestor keeps the English strings it rendered first. The French setup and login pages showed mixed languages until UX-683 added the subscription to the auth pages; only one browser test (setup in French) caught it.
- Impact: Any other surface outside the dashboard shell can regress the same way silently.
- Desired outcome: A guard (lint rule or a test that renders each public route in fr, es and de and finds no English base strings) instead of relying on per-component discipline.
- Source: UX-683, 2026-11-18.
- Tasks: none

## [ISSUE-202] Unused Studio message keys and retired editor leftovers

- Type: proposal
- Status: open
- Evidence: About 209 keys of `apps/web/messages/en.json` are not referenced statically from `apps/web/src` (some may be built dynamically); UX-683 removed only the 43 its deletions orphaned. The development-only `?editor=legacy` switch (`configuredEditor`) still exists on the post and publication routes, and recovery still reads legacy `postdot:publication-editor:v3:` local copies.
- Impact: Translators and the copy guards maintain text nobody sees; dead switches keep code paths alive.
- Desired outcome: Classify the unused keys (dynamic or dead), delete the dead ones with a guard against new ones; retire the legacy editor switch; drop the v3 recovery reader one release after 0.1.0-alpha.8.
- Source: UX-683, 2026-11-18.
- Tasks: none

## [ISSUE-203] Should "Save" apply channels the person did not change?

- Type: question
- Status: open
- Evidence: In the post editor, "Save" applies every channel with pending changes, which includes a channel whose draft was never applied even when the person only edited another channel (SPEC-013 "applies the post text and every changed channel version"). Seen while migrating `publication-concurrent-editing.spec.ts`.
- Impact: Probably what people expect ("what will be published equals what is shown"), but it can surprise someone who edited one channel on purpose.
- Desired outcome: Owner decision; if it stays, name the channels Save will apply (for example in its tooltip or a count).
- Source: UX-683, 2026-11-18.
- Tasks: none

## [ISSUE-210] External tools cannot react to what happens in Postdot

- Type: proposal
- Status: open
- Evidence: Postdot emits no general lifecycle events to the outside. What exists: the custom HTTP channel in `postdot_webhook` mode sends one event, `publication.delivery` (`packages/custom-http/src/contract.ts`), because it is a destination, not a subscription; the project event stream (`apps/api/src/modules/projects/realtime-routes.ts`) is server-sent events reserved to human sessions (API keys get 403); notifications cover published, failed and ambiguous outcomes, in Studio and by e-mail; the n8n node has actions only, no trigger. Postiz users ask for lifecycle webhooks (gitroomhq/postiz-app#1191, 7 votes).
- Impact: An automation or an AI workflow cannot start when a draft is created, a publication is approved, fails, or a manual publication becomes due. Manual channels are where this matters most: an external script or agent could publish on a platform Postdot cannot reach, then report the URL back.
- Desired outcome: A person subscribes an endpoint (or an n8n trigger, or a future built-in agent) to chosen events of a project, with signed deliveries, retries and a delivery log; an external tool can claim a due manual publication and confirm it with the published URL. First decide whether a custom HTTP channel already covers "publish this manual post elsewhere" and document it if so.
- Source: owner request, 2026-11-18.
- Tasks: API-695, API-696, UX-697, DOCS-698, INT-699 (SPEC-014 accepted, 2026-11-19)

## [ISSUE-211] A built-in AI agent in Studio

- Type: proposal
- Status: open
- Evidence: Postdot already exposes an MCP server with scoped tools, a REST API, a CLI and an n8n node, so external agents can operate it. The owner wants an agent inside Studio: a chat in the person's language, acting through tools within permissions the person grants, and later started by events (ISSUE-210), as Twenty CRM does. Competitors ask for bring-your-own-key and custom OpenAI-compatible base URLs (gitroomhq/postiz-app#1074, #498, #256).
- Impact: Makes Postdot usable by conversation, and turns events into automations without external tooling.
- Desired outcome: A decision on framework, provider layer (OpenAI-compatible, Anthropic, local models), reuse of the MCP tool catalog and API key scopes for permissions, key storage and cost limits, and event triggers with human approval for risky actions. Also assess the owner's idea of driving subscription CLIs (Claude Code, Codex, Gemini CLI) from the server, which is cheaper for users but fragile to install, update and authenticate, and must respect each provider's terms.
- Research (2026-11-18, [AI agent survey](reviews/2026-11-18-ai-agent-survey.md)): Twenty uses the Vercel AI SDK with lazily discovered tools, chat runs under the user's own role, and event triggers skip agent-caused events and run under a dedicated role. Suggested fit: Vercel AI SDK (Apache-2.0), provider registry for OpenAI-compatible, OpenAI Responses and Anthropic, keys encrypted with the existing secret cipher, an in-process executor shared with the MCP catalog, `confirm` rules mapped to tool approval, triggers on the existing scheduler with no new broker. Subscription CLIs on the server conflict with the consumer terms of Anthropic, OpenAI and Google as reported (to confirm before any decision) and would run a shell next to the instance secrets; the supported path for subscription users is their local CLI connected to Postdot's MCP endpoint.
- Owner direction (2026-11-20): subscriptions are a plus, not the core. Rely on a well-maintained package suite for providers, models and authentication (API key, OAuth, subscriptions) rather than building that layer; learn first from open-source products that already ship the experience (Twenty CRM, trycompai/crm, Postiz, Openpost) and compare agent libraries (TanStack AI, Vercel AI SDK, Mastra, OpenAI Agents SDK, LangGraph) against the single-process constraints. SPEC-018 is to be revised accordingly.
- Study (2026-11-20, [agentic products and libraries](reviews/2026-11-20-agentic-products-study.md)): competitors in our category have no multi-provider embedded agent; candidates are pi (`pi-ai` with official ChatGPT plan login, `pi-agent-core`) or the Vercel AI SDK end to end; next is a one-day spike of the pi option.
- Spike (2026-11-20, AI-708, carried into branch `feat/assistant`): pi-ai plus pi-durable work in one Bun process with per-person SQLite files, in-process MCP tools under the person's access, approval cards that survive restarts and streamed answers; +0.9 MB bundle, +6 MB idle, about +25 MB in use. Small models fail on program-shaped tool schemas, so the assistant needs its own tools. SPEC-018 revised with the stack and four decisions for the owner.
- Decision (owner, 2026-11-20): recommendations taken, [ADR-104](decisions/ADR-104-assistant-in-studio.md); steps 1 and 2 ship together as AI-709 and AI-710.
- Owner direction (2026-11-20, on the panel proposal): the assistant is a way of working in its own right, not a drawer meant to be closed. Reference: Cursor 2, Claude and ChatGPT desktop, Twenty's AI view. A persistent, resizable workspace beside the classic Studio (never over it), conversation history in the sidebar, a rich composer (attachments, dictation, model choice), Studio pages opened beside the conversation, and rich displays in answers (post previews, charts; format to study). Later: documentation tools and non-sensitive installation context. Proposal: [Studio editing and assistant](https://claude.ai/artifact/THqQftHjBXsQ3eqkhjcZtF).
- Decision (owner, 2026-11-27): recommendations 3a to 3c taken (several conversations, models enabled by the administrator and chosen per conversation, typed rich blocks drawn by Studio); [SPEC-019](specs/SPEC-019-assistant-workspace.md) defines the workspace in four steps.
- Spec: [SPEC-018](specs/SPEC-018-assistant-in-studio.md) proposes three steps (bring your own key, Sign in with ChatGPT, event-driven runs) after checking subscription routes on 2026-11-20.
- Owner position (2026-11-18): Postdot targets one person running their own instance with their own subscription, not a hosted service; most of that audience pays for AI subscriptions and few use metered APIs, which cost far more for the same volume. Subscription CLIs remain desirable; the obstacles are technical (installing, updating and authenticating CLIs on a server) and the providers' terms, not multi-user abuse. Priority: last, after the smaller items.
- Source: owner request, 2026-11-18.
- Tasks: none

## [ISSUE-212] Stronger sign-in options suited to self-hosting

- Type: proposal
- Status: open
- Evidence: Sign-in is e-mail and password through Better Auth (`packages/auth/src/plugins.ts`: admin, organization, apiKey). Public signup already closes after bootstrap and access is by invitation. Self-hosters of competing tools ask for 2FA, passkeys and OIDC (gitroomhq/postiz-app#807; brightbeanxyz/brightbean-studio#22, #23).
- Impact: An instance exposed on the internet relies on passwords alone.
- Desired outcome: Options that need no third-party application first: TOTP two-factor with backup codes, passkeys (WebAuthn, bound to the instance's domain). Then optional OIDC single sign-on against the operator's own identity provider (Authentik, Keycloak, Pocket ID, Authelia), configured by the operator. Social OAuth logins are out of scope.
- Source: owner discussion, 2026-11-18.
- Tasks: AUTH-700, AUTH-701, AUTH-702, DOCS-703 (SPEC-015 accepted, 2026-11-19)

## [ISSUE-213] Which new platforms bring value to a self-hosted user

- Type: question
- Status: open
- Evidence: Competitors' most requested platforms: Pixelfed (gitroomhq/postiz-app#510, 18 votes), Threads, YouTube, TikTok, Pinterest, Reddit, Google Business Profile. Owner experience: TikTok direct posting needs an audited platform application, out of reach for an individual; YouTube works with a Google Cloud application in testing mode but setup is tedious. Both suit a hosted service holding one approved application, which is not planned.
- Impact: Adding a logo nobody can connect brings no value; each provider costs maintenance.
- Desired outcome: A short list ranked by "a self-hoster can connect it alone in minutes" and demand, with setup effort recorded per provider (as `providers/setup-effort.mdx` does). Likely first candidates to verify: Pixelfed (Mastodon-like API, per-instance app registration), Threads, Reddit.
- Source: owner discussion, 2026-11-18.
- Proposal: [SPEC-017](specs/SPEC-017-next-platforms.md), accepted and deferred 2026-11-20 (Studio, UX and the agent study first).
- Tasks: none

## [ISSUE-215] Should media be shareable between projects?

- Type: question
- Status: open
- Evidence: Media belong to one project. Owner scenario (2026-11-18): two projects announce the same event (a personal account and the product account both post about a stable release) and want the same video or image. Today this works by uploading the file twice, or by sharing the channel of one project with the other (ADR-095) and posting from there. The owner has not met the need in practice and considers it rare.
- Impact: Sharing would add cross-project ownership, permissions, usage protection and deletion rules to media, which today rely on one project owning each asset (usage protection, trash and retention); a mistake there produces orphan files or posts whose media disappear.
- Desired outcome: Decide from real use. Until a case shows that duplication or channel sharing is not enough, keep media project-scoped. If it comes back, compare "copy to another project" (no shared ownership) before any shared library.
- Tasks: none

## [ISSUE-216] Diagnosing a problem on a production instance is hard

- Type: proposal
- Status: open
- Evidence: The SMTP test (GH #49) returns one generic message for every failure and drops the cause. The API logs with pino (`LOG_LEVEL`) and exposes metrics (`docs/(self-hosting)/(operations)/metrics.mdx`), but Studio offers no way for a person to see why an operation failed, nor to produce a report to share with whoever helps them. Earlier decisions rejected third-party telemetry for a self-hosted product (ADR-042, ADR-051) and set redaction rules for operational logs (ADR-018, ADR-060); OpenTelemetry export was never decided.
- Impact: The owner, running alpha.8 in production on Kubernetes, could not tell whether the SMTP failure was configuration, TLS or a blocked port. Other users will hit the same wall without anyone to ask.
- Desired outcome: (1) failures shown in Studio say which step failed with a safe, specific reason; (2) an administrator can download a redacted diagnostic report (version, configuration summary without secrets, recent sanitized errors, connectivity checks such as SMTP and provider reachability) to attach to an issue; (3) an optional, operator-enabled OpenTelemetry export (traces, metrics, logs) for those who run a collector, off by default, never phoning home. Discuss scope with the owner before tasks.
- Source: owner discussion, 2026-11-19.
- Proposal: [SPEC-016](specs/SPEC-016-diagnosing-a-running-installation.md), accepted 2026-11-19.
- Tasks: OPS-704, UX-705, OPS-706, DOCS-707

## [ISSUE-217] A post created through the API opens with "Changes pending"

- Type: problem
- Status: open
- Evidence: A post created with `POST /api/projects/{projectId}/posts` (as the CLI, MCP and n8n do) and opened in Studio without any edit shows "Changes pending" and an enabled Save, for X and manual channels alike, with no write request sent. `channelHasPendingChanges` in `apps/web/src/components/post-composer/existing-post-composition.ts` counts a channel as pending when `editor.selectedTarget` is null, and a post created this way has a draft but no selected version yet.
- Impact: Every post an agent or script prepares asks the person to save something they did not change, and the indicator stops meaning "you have unsaved work".
- Desired outcome: Opening an untouched post shows it as saved. Decide whether creation should select the initial draft (server) or an unselected first draft should not count as pending (Studio), consistently with scheduling, which needs a selected version.
- Analysis (2026-11-19): Studio creates posts through the same endpoint, so every new unscheduled draft opens this way. A selected version is the one that will publish; Save applies (promotes) every channel whose draft differs from it or that has none, and browser tests cover that ("applies a draft version once"). Two fixes were ruled out: treating an unselected draft as not pending (Save would no longer apply new drafts, breaking that contract), and selecting the version at creation (promotion needs `publication:dispatch` for API keys while creation needs `publication:manage`, and unscheduled creation does not pin media representations, which may still be processing). The remaining question is wording: for a channel never applied, the state means "waiting for someone with dispatch rights to accept it", not "you have unsaved edits".
- Desired outcome (revised, owner approved 2026-11-19): an untouched, never-applied channel reads "Not applied yet" and the action reads "Apply", without a discard action; "Changes pending" keeps meaning edits made since the last applied version.
- Status note: implemented on `milestone/alpha-10` (2026-11-19).
- Source: found while capturing the composer for GH #50, 2026-11-19.
- Tasks: none

## [ISSUE-219] Sign-in follow-ups after SPEC-015

- Type: proposal
- Status: open
- Evidence: AUTH-700 to AUTH-702 shipped two-factor, passkeys and one OIDC provider. Left out: the optional "identity provider only" setting (hide the password form for everyone except the offline recovery path); trials against real Authentik, Keycloak, Pocket ID and Authelia instances (tests use a generic fake provider, the docs give issuer formats from each provider's documentation); passkeys do not satisfy the two-factor requirement because the password still works next to them (owner may prefer otherwise).
- Impact: Teams that manage access only in their provider still see a password form; a provider-specific quirk could surface only in the field.
- Desired outcome: Decide on "identity provider only" with the owner; run each recipe once against a real provider (container) and adjust the docs.
- Source: AUTH-702 delivery, 2026-11-19.
- Tasks: none

## [ISSUE-227] Undoing a manual publication is not reflected in delivery analytics

- Type: problem
- Status: resolved 2026-11-28: the analytics store reverses the publish an undo takes back in the same range (count, bucket, destination, lifecycle, latency); `analytics-store.test.ts` covers it and the guard test lists no known gap.
- Evidence: QA-717 sweep, 2026-11-27: `publication.publish_undone` is written to the audit history but `packages/db/src/analytics-store.ts` does not read it, so an undone manual publication still counts as published and the report shows the incomplete-history notice for that period. Listed as a known gap in `packages/db/src/analytics-actions.test.ts`.
- Rule: every publication audit action is either read for metrics or declared as changing none (guard test).
- Impact: Published counts can be one too high after an undo; the notice tells the person history is incomplete.
- Desired outcome: Reverse the published outcome on undo in the historical accumulator, with a store test, then remove the known gap.
- Source: QA-717 sweep.
- Tasks: none

## [ISSUE-228] The production bundle resolution probe fails locally

- Type: problem
- Status: resolved 2026-11-28: the bundle now requires `fs/promises` and `ws` (OpenAI's client); both resolve without packages (a Node builtin subpath and a module Bun provides), so `scripts/bundle-requires.ts` classifies them as builtins. It failed in CI as well, not only locally.
- Evidence: 2026-11-27, `bun test scripts`: `scripts/production-bundle-dependency.test.ts` reports that the bundle working directory "can still resolve fs/promises, ws". It fails the same way on `f94b7fdd3`, before the assistant merge, with Bun 1.4.4.
- Rule: a local test that fails on a clean checkout hides real regressions in the same suite.
- Impact: the scripts suite is never green locally, so a new failure there is easy to miss.
- Desired outcome: find whether Bun now resolves `fs/promises` as a builtin and `ws` from its global cache, adjust the probe to test only what the image lacks, and check it in CI.
- Source: AI-718 and AI-719 integration.

## [ISSUE-229] The API has no global request body limit

- Type: problem
- Status: resolved
- Evidence: alpha.10 dependency audit, 2026-11-27: Zod below 4.6.6 can exhaust memory while validating oversized constrained collections (GHSA advisory listed in the alpha.10 release notes draft), and Better Auth, the MCP SDK and the Bluesky client still validate with it. Apart from one account route that returns 413, `apps/api/src` sets no request body limit, so Bun's default (128 MB) applies to every route.
- Rule: every public route bounds what it reads before parsing or validating it.
- Impact: a single large request can use a lot of memory on a small installation, with or without the Zod advisory.
- Desired outcome: a global JSON body limit sized for the largest legitimate request (media uploads keep their own limits), a 413 problem response, tests, and the limit documented for reverse proxies.
- Source: alpha.10 release preparation.
- Resolution: A 16 MiB pre-parse guard returns HTTP 413 and preserves the existing upload and MCP bounds. [Evidence](worklogs/2026-11-28-ISSUE-229.md).

## [ISSUE-230] Accessible names leave out the visible text of some controls

- Type: problem
- Status: resolved
- Evidence: alpha.10 release preparation, 2026-11-28: axe-core 4.14 reports `label-content-name-mismatch` (the "label in name" success criterion 2.5.3) across the suite. Controls whose `aria-label` does not contain their visible text: the header search button (shows the Ctrl K hint), the account menu trigger (shows the person's name, named "Open account menu"), the publication "When and how" summary, the "Add channel" button in the composer, editor toolbar buttons such as Heading, month calendar day cells, the media accessibility popover trigger, and the manual kit copy buttons. axe stays pinned to 4.13.0 for alpha.10.
- Rule: a control with visible text has an accessible name that starts with, or at least contains, that text; icon-only controls keep their label.
- Impact: speech-control users say what they see and the control does not respond.
- Desired outcome: fix each control (drop the `aria-label` when the visible text is the name, or include it), add a guard where possible, upgrade `@axe-core/playwright` to 4.14 or later and keep the suite green.
- Source: dependency upgrade for alpha.10.
- Resolution (2026-11-28): axe 4.14.1 passed all 175 selected browser tests across the initial shards and targeted reruns. [Worklog](worklogs/2026-11-28-ISSUE-230.md).

## [ISSUE-231] A PostgreSQL serialization failure escaped the transaction retry

- Type: problem
- Status: resolved
- Evidence: main CI after PR #59, 2026-11-28, job "Unit tests on PostgreSQL": `apps/api/src/modules/workflow/worker-concurrency.test.ts` "a publication backlog in concurrent projects cannot starve replies or first comments" failed with `could not serialize access due to read/write dependencies among transactions` (40001, "Canceled on identification as a pivot, during write", raised from `OnConflict_CheckForSerializationFailure`). `packages/db/src/sql/postgres-adapter.ts` retries 40001 and 40P01 up to 8 times inside transactions; the same run passed on PR CI, locally and on rerun.
- Rule: every write that can lose a serialization race runs inside the retrying transaction path, or its caller retries.
- Impact: on PostgreSQL, a busy installation can fail a worker step instead of retrying it.
- Desired outcome: find the statement that ran outside the retry (or exhausted it), cover it, and add a stress test that repeats the scenario on PostgreSQL.
- Source: alpha.10 release.
- Resolution (2026-11-28): Equal-jitter retry backoff, exclusive in-process retry escalation after two conflicts, savepoint conflict preservation, and reduced worker contention capped all 2,275 instrumented transactions at 3 attempts with 0 failures across 30 PostgreSQL 18 reruns. [Worklog](worklogs/2026-11-28-ISSUE-231.md).
