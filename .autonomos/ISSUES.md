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

## [ISSUE-204] Instance bootstrap with an API key can fail on PostgreSQL

- Type: problem
- Status: resolved (2026-11-18)
- Evidence: CI run 44318221807 (PR #40), "Unit tests on PostgreSQL": `access HTTP routes > closes public sign-up in token_required mode and bootstraps admin, workspace, session cookie, and API key atomically` returned 500 instead of 201. The log shows `[Better Auth]: Failed to delete expired API keys: PostgresError: cannot run a query after its transaction or savepoint ended`. The same code passed on the previous run; the API key plugin's background expired-key cleanup appears to run on the bootstrap transaction after it ended (ambient transaction from ADR-097 leaking into a fire-and-forget query).
- Impact: Intermittent 500 on `POST /api/instance/bootstrap` with an initial API key on PostgreSQL instances (AUTH-648); intermittent CI.
- Desired outcome: Fire-and-forget work started inside a request transaction runs outside it (or the cleanup is disabled during bootstrap); a test that reproduces the race.
- Source: PR #40 CI, 2026-11-18.
- Resolution: reproduced on every run against a local PostgreSQL 18. The bootstrap route now runs the plugin's expired-key cleanup before opening its transaction, so key creation inside it skips the cleanup (ten-second throttle). An adapter-level fix (closing the frame when the body returns) did not help: the cleanup query is already in flight on the transaction connection.
- Tasks: none

## [ISSUE-205] The access suspension journey is timing-sensitive

- Type: problem
- Status: resolved (2026-11-18)
- Evidence: `e2e/web-314-editor-access-state.spec.ts:10` ("an ambiguous signal suspends writes, verifies once, then shows removal") failed in PR #40 CI (run 44319733363: the editor textbox was gone while "Checking project access…" should hold it frozen) and once in five local development-mode repeats (test timeout; the typed attempt after revocation never reached the editor). The live revocation signal can start verification, or conclude removal, before the test's held membership read and its typed write.
- Impact: Intermittent CI; possibly a real path where removal is shown without the frozen intermediate state.
- Desired outcome: Determine whether the product can skip the frozen state (then decide if that is acceptable) and make the journey deterministic by controlling the live signal as well as the membership read.
- Source: PR #40 CI, 2026-11-18.
- Resolution: the CI trace showed a navigation to `/publications/new`. The live revocation froze the editor while the test was typing; the frozen editor lost focus, so the typed letters reached the document and the plain N shortcut (new post) fired. A real hazard for anyone typing at that moment. N now does nothing when it arrives within a second of another key. 4/4 local repeats in development mode.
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
- Spike (2026-11-20, AI-708, branch `spike/assistant`): pi-ai plus pi-durable work in one Bun process with per-person SQLite files, in-process MCP tools under the person's access, approval cards that survive restarts and streamed answers; +0.9 MB bundle, +6 MB idle, about +25 MB in use. Small models fail on program-shaped tool schemas, so the assistant needs its own tools. SPEC-018 revised with the stack and four decisions for the owner.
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

## [ISSUE-214] Browser tests fail intermittently on the production build

- Type: problem
- Status: resolved (2026-11-20): the measured specs wait for settled states, the refetch race was a product bug (fixed in #56), and emoji insertion is now its own undo step instead of merging with the previous edit. The four named specs passed 75 runs in a row.
- Evidence: On PR #46 (run 44408936164, shard 4/5) `e2e/settings-people.spec.ts` measured the invitation e-mail and role labels 1.4 px apart (limit 1 px) and `e2e/queue-bulk-actions.spec.ts` did not find the bulk action bar after rescheduling two publications. Both passed on rerun and twice locally with `POSTDOT_E2E_PRODUCTION_WEB=true`. The same run also showed `publication-media` depending on which of two same-time publications leads a grouped calendar entry (fixed on PR #43), and `editor-experiment` emoji undo failing once on the development server. On PR #43 (run 44411996480, shard 3/5) `publication-concurrent-editing.spec.ts` "applies a scheduled version once" hit its 30 s timeout in CI while it takes about 6 s locally (3 of 3 passes); a full rerun passed. It failed again on PR #54 (run 44426327071): the trace shows two editor refetches that left while the held apply had not reached the server; they landed after it, the editor adopted them over the acknowledged result (the stale guard compared draft revisions only), and the next fresh refetch looked like a change made elsewhere, so a "This post changed elsewhere" conflict blocked the person's own next save. A real product race, fixed by also treating a refetch with an older application sequence as stale (branch `fix/stale-refetch-after-apply`).
- Impact: A red round costs about 8 minutes and erodes trust in the suite.
- Desired outcome: Each test waits for the state it asserts (dialog open animation finished, bar rendered after the refresh) instead of measuring a transient frame; no rerun needed for these specs.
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

## [ISSUE-218] Webhook follow-ups left after the first delivery engine

- Type: problem
- Status: resolved (2026-11-20)
- Evidence: API-695 shipped with two shortcuts. (1) The "webhook paused" alert reuses the `publication_failed` notification kind with a `webhook_subscription` subject, because notification kinds are fixed by CHECK constraints on five tables; a person who turns off failure notifications also loses webhook pause alerts, and the alert is in-app only. (2) A manual redeliver that fails records a `failed` row, which the dispatcher treats as the end of a retry cycle, so redelivering the event that is currently retrying restarts its 3-day window.
- Impact: Small: pause alerts follow a preference with another name; a person who keeps redelivering a failing event delays the automatic pause.
- Desired outcome: A dedicated `webhook_paused` kind (one migration rebuilding the constrained tables, SQLite and PostgreSQL) with its own preference and e-mail; manual redelivery rows that do not affect the automatic retry cycle (a separate status or a `manual` flag).
- Resolution: migration 0011 adds the `webhook_paused` notification kind (own in-app preference and e-mail to owners) and a `manual` flag on webhook deliveries that the retry cycle and the pause ignore.
- Source: review of API-695 step B, 2026-11-19.
- Tasks: none

## [ISSUE-219] Sign-in follow-ups after SPEC-015

- Type: proposal
- Status: open
- Evidence: AUTH-700 to AUTH-702 shipped two-factor, passkeys and one OIDC provider. Left out: the optional "identity provider only" setting (hide the password form for everyone except the offline recovery path); trials against real Authentik, Keycloak, Pocket ID and Authelia instances (tests use a generic fake provider, the docs give issuer formats from each provider's documentation); passkeys do not satisfy the two-factor requirement because the password still works next to them (owner may prefer otherwise).
- Impact: Teams that manage access only in their provider still see a password form; a provider-specific quirk could surface only in the field.
- Desired outcome: Decide on "identity provider only" with the owner; run each recipe once against a real provider (container) and adjust the docs.
- Source: AUTH-702 delivery, 2026-11-19.
- Tasks: none

## [ISSUE-220] A manual publication cannot be recorded before its scheduled time

- Type: problem
- Status: resolved (2026-11-20): Studio, API, MCP and CLI record a scheduled manual publication at any time; the outcome store no longer requires the scheduled time to have passed. Sweep: cancel, retry, undo and ambiguous review are gated by state, not by time, so no other action had this flaw.
- Evidence: Owner, 2026-11-20. A post planned for 14:00 had two manual channels (X, daily.dev); the owner posted both by hand before 14:00 and could not mark them published: "Mark published" only appears once the time has passed. The rule is enforced twice: Studio shows the action only when `due` (`publication-lifecycle-panel.tsx:44`, `dashboard-publication-parts.tsx:294`) and the outcome store requires `publications.scheduled_at <= now` (`packages/db/src/manual-store/publication-outcome-store.ts:71,208`). The workaround (moving the time earlier) then hits `editor_schedule_past` and the editing problems of ISSUE-221.
- Rule: a person may always record what already happened. A schedule is an intention, not a lock on reporting the real outcome.
- Impact: Manual channels are the main use for people who publish ahead of time; the only way out is a frustrating edit.
- Desired outcome: "Mark published" available on any scheduled manual publication (Studio, API, MCP, CLI), recording the real publication time; due-only behavior kept for reminders and the `publication.due` event. Sweep: other actions gated on time or state that block reporting reality (cancel, retry, undo, review of ambiguous outcomes).
- Source: owner report, 2026-11-20.
- Tasks: none

## [ISSUE-221] Changing an existing post is confusing: hidden save, local copies, reconciliation dialogs

- Type: problem
- Status: open
- Evidence: Owner, 2026-11-20, changing the time of a scheduled publication on the post page (`post-composer/existing-post-page.tsx`, `use-existing-post-composition.ts`): (1) the new time is kept as an unsaved change, with nothing saying so at the place of the change; (2) the save action sits at the bottom of a scrolling pane, out of view, and the pane gives no sign that it scrolls (see ISSUE-224); (3) saving then raises "local copy" versus "saved version" recovery and comparison dialogs (`editor_recovery_choice_*`, `editor_server_newer_local`, `editor_post_conflict_*`) that the owner found hard to understand, for a single-person edit. The owner questions keeping a local copy next to the server copy at all.
- Rules: (a) when there are unsaved changes, the save action is always visible (sticky bar) and the page says what is unsaved; (b) simple, low-risk edits such as a time or a delivery mode apply immediately, or in one obvious step; (c) local recovery is a silent safety net after a crash, not a choice offered during normal editing; conflict dialogs appear only for real concurrent edits by someone else, in plain words.
- Impact: The most common edit (move a publication) feels broken; trust in saving is lost.
- Desired outcome: A design pass on editing existing posts (save model, autosave or explicit save, recovery and conflict copy), then the change. Sweep: every form whose save button can leave the viewport (settings cards, channel profile editor, provider applications, webhooks, sign-in settings) and every place that keeps a browser copy of server data.
- Source: owner report, 2026-11-20.
- Tasks: none

## [ISSUE-222] Popovers without padding and icon buttons without a tooltip

- Type: problem
- Status: open
- Evidence: Owner, 2026-11-20: the publication time popover on the post page has no inner padding (content touches the border) and its calendar icon button has no tooltip (`post-composer/existing-post-channels.tsx:111-125`). Cause: the UI kit's `PopoverContent` (`packages/ui/src/components/popover.tsx`) has no default padding, so each use must add it; one other use lacks it (`providers/telegram/connection-dialog.tsx:175`). A scan finds about 50 of 68 icon-only buttons (`size="icon*"`) with no tooltip, most in `workspace-groups-section.tsx`, `two-factor-setup.tsx`, `thread-control.tsx`, `project-members-section.tsx`, `configured-publication-editor.tsx` and `media-attachment-picker.tsx` (heuristic count, to confirm).
- Rules: shared components carry the right defaults (padding in `PopoverContent`, opt-out when needed); every icon-only button has a tooltip naming its action, in addition to its accessible name.
- Impact: Unfinished look; icons whose meaning must be guessed.
- Desired outcome: Default padding in the popover component and a review of its uses; tooltips on every icon-only button, with a lint or test guard so new ones cannot ship without one; the rules written in DESIGN.md.
- Source: owner report, 2026-11-20.
- Tasks: none

## [ISSUE-223] The Groups tab of People looks unfinished and unlike other settings pages

- Type: problem
- Status: open
- Evidence: Owner, 2026-11-20, screenshot of Settings › People › Groups (`components/workspace-groups-section.tsx`): a "Groups" heading repeated under the "Groups" tab, a "Create group" button inside an otherwise empty bordered box, group blocks with uneven spacing, an empty divider row, default groups showing raw English names ("Administrators", "Editors", "Reviewers", "Viewers") in a French interface, and edit icons without tooltips (ISSUE-222). It does not follow the settings anatomy used by the Members tab and other settings pages.
- Rule: every settings page uses the same anatomy (page header with its primary action, cards, rows, empty states); names Postdot creates are translated.
- Impact: The page looks broken next to the rest of Studio.
- Desired outcome: Rebuild the Groups tab on the shared settings anatomy, translate default group names at display, and sweep all settings pages for the same drift (duplicate headings, actions inside empty boxes, inconsistent spacing).
- Source: owner report, 2026-11-20.
- Tasks: none

## [ISSUE-224] Studio scrolls inside a pane, with no sign that more content is below

- Type: problem
- Status: open
- Evidence: Owner, 2026-11-20: the Studio layout scrolls an inner pane rather than the browser window, so the usual cues (window scrollbar, scroll position) are missing and content or actions below the fold go unnoticed, as with the post page's save button (ISSUE-221).
- Rule: content that continues below the fold must look like it does (visible scrollbar or edge fade), and important actions must not depend on scrolling.
- Impact: People miss actions and content on every long page.
- Desired outcome: Decide between window scrolling and a visible scroll affordance for the main pane, apply it to every layout, and check long pages (post page, settings, channel pages) at desktop and phone widths.
- Source: owner report, 2026-11-20.
- Tasks: none
