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
- Progress (2026-11-28): SPEC-018 steps 1-2 (AI-709, AI-710) and SPEC-019 steps 1-3 (AI-718, AI-719, AI-720) shipped in 0.1.0-alpha.10; SPEC-019 step 4 (AI-725, media references and dictation) completed on milestone/alpha-11. Remaining scope: SPEC-018 step 3 (Sign in with ChatGPT), step 4 (event-driven runs) and image generation.
- Spec: [SPEC-018](specs/SPEC-018-assistant-in-studio.md) proposes three steps (bring your own key, Sign in with ChatGPT, event-driven runs) after checking subscription routes on 2026-11-20.
- Owner position (2026-11-18): Postdot targets one person running their own instance with their own subscription, not a hosted service; most of that audience pays for AI subscriptions and few use metered APIs, which cost far more for the same volume. Subscription CLIs remain desirable; the obstacles are technical (installing, updating and authenticating CLIs on a server) and the providers' terms, not multi-user abuse. Priority: last, after the smaller items.
- Source: owner request, 2026-11-18.
- Tasks: none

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

## [ISSUE-219] Sign-in follow-ups after SPEC-015

- Type: proposal
- Status: open
- Evidence: AUTH-700 to AUTH-702 shipped two-factor, passkeys and one OIDC provider. Left out: the optional "identity provider only" setting (hide the password form for everyone except the offline recovery path); trials against real Authentik, Keycloak, Pocket ID and Authelia instances (tests use a generic fake provider, the docs give issuer formats from each provider's documentation); passkeys do not satisfy the two-factor requirement because the password still works next to them (owner may prefer otherwise).
- Impact: Teams that manage access only in their provider still see a password form; a provider-specific quirk could surface only in the field.
- Desired outcome: Decide on "identity provider only" with the owner; run each recipe once against a real provider (container) and adjust the docs.
- Source: AUTH-702 delivery, 2026-11-19.
- Tasks: none

## [ISSUE-232] The Assistant has no visible entry point

- Type: bug, proposal
- Status: resolved
- Evidence: Owner on 0.1.0-alpha.11 (2026-11-29): after sign-in nothing offers the Assistant;
  it is configured under Settings, Installation, System, far down the page. After enabling it,
  the home page still showed no Studio/Assistant switch. `AssistantModeSwitch` renders only
  when the shell's `assistant-status` query reports `enabled`; that query is not invalidated
  when assistant settings are saved and does not poll while disabled, so the switch appears
  only after a reload or window focus.
- Impact: The product's agent workspace, its main direction, looks absent.
- Desired outcome: The Assistant space is always reachable from the sidebar. When no model is
  configured it explains why it cannot answer yet: administrators get a direct link to set it
  up, other people are told to ask an administrator. Saving assistant settings refreshes the
  shell at once.
- Rule and sweep: a setting that reveals or hides a surface must refresh that surface when
  saved; check every installation and project setting that gates navigation or a panel.
- Resolution: Assistant is reachable before setup and refreshes after configuration saves.
  Playwright reproduced the missing switch for both roles and passed 42 Assistant and sidebar
  cases after the fix. See the [worklog](worklogs/2026-11-29-ISSUE-232.md).

## [ISSUE-233] Switch thumb touches the track edge when checked

- Type: bug
- Status: resolved (2026-11-29)
- Evidence: Owner screenshot (2026-11-29, also reported earlier): the checked thumb sits flush
  against the right edge. `packages/ui/src/components/switch.tsx` sizes the track and thumb in
  rem (`w-10`, `size-4`) but positions the thumb in px (`translate-x-[3px]`,
  `translate-x-[21px]`, `h-[22px]`). With a browser font size other than 16 px the track
  shrinks (35 px at 14 px) while the travel stays 21 px, so a 14 px thumb ends at 35 px.
- Desired outcome: geometry in one unit system so the gap is equal on both sides at every
  font size and zoom; a visual or computed-geometry test at a non-default root font size.
- Rule and sweep: a component's geometry never mixes rem sizes with px offsets; sweep
  `packages/ui` (checkbox, radio, slider, toggle groups, progress, tabs indicator) and Studio
  components with absolute offsets.
- Resolution: Switch geometry scales with the root font size. Playwright passed all nine runs
  across 14, 16 and 20 px. The 16 px captures matched pixel for pixel in both themes.
  [Worklog and sweep](worklogs/2026-11-29-ISSUE-233.md).

## [ISSUE-234] Requiring two-factor authentication starts an unannounced one-way setup

- Type: bug, proposal
- Status: resolved
- Evidence: Owner (2026-11-29): turning on "Require two-factor authentication for everyone"
  saves at once and immediately sends the administrator into a password confirmation and QR
  enrolment; signing out and back in leads to the same screen, so it cannot be abandoned.
  Turning two-factor authentication off for one's own account is one click with no
  explanation of what is lost or how to turn it back on.
- Impact: An administrator can lock themselves into a flow by testing a switch; people cannot
  tell what disabling deletes (authenticator secret, backup codes, trusted devices).
- Desired outcome: Requiring two-factor authentication opens a confirmation that says who is
  affected, that each person (including you) must set it up at next sign-in, and what happens
  to people without it; the administrator can enrol first, then require. Disabling one's own
  two-factor authentication confirms and says what is removed and that turning it on again
  means scanning a new code. Review single sign-on enforcement and passkey removal for the same
  gaps.
- Rule and sweep: any setting that can sign people out, lock them out or start a mandatory flow
  asks for confirmation that states its consequences and the way back; sweep security, sign-in,
  email, access and lifecycle settings.
- Resolution (2026-11-29): Added confirmation dialogs stating consequences and the way back for
  requiring two-factor (with inline "Set up yours first" enrolment for un-enrolled
  administrators), turning off single sign-on, disabling installation members, removing
  workspace members, and turning off email delivery; updated disabling personal two-factor
  (and cleared all trusted devices on disable in `packages/auth`), regenerating backup codes,
  and removing passkeys; kept Sign out (no bypass) on `/two-factor-setup`; filed ISSUE-237 for
  platform-application disable impact confirmation. Verified with unit tests (14 passed),
  Playwright `--repeat-each=3` on `two-factor`, `passkeys`, `single-sign-on`, and
  `security-confirmations` (24 passed across runs), EN/FR dialog screenshots, and
  `bun run check:quick`. See `.autonomos/worklogs/2026-11-29-ISSUE-234.md`.

## [ISSUE-235] Installation settings put most configuration in one System page

- Type: proposal
- Status: resolved
- Evidence: Owner (2026-11-29): Settings, Installation, System holds email, sign-in and
  security, assistant models, dictation and more, so important features look hidden and
  "advanced".
- Desired outcome: Installation settings split into named pages people can find from the
  settings navigation (for example General, Sign-in and security, Email, Assistant with models
  and dictation, Platforms, Diagnostics), each with its own save bar; search and the command
  palette reach them; docs, CLI and MCP names follow the same grouping.
- Resolution (2026-11-29): General, Sign-in and security, Email, and Assistant are
  separate destinations. The former System route preserves section links and context.
  Playwright covered navigation, aliases, the phone drawer and existing form workflows.
  [Validation and captures](worklogs/2026-11-29-UX-730.md).

## [ISSUE-236] The Assistant supports one provider at a time and models are chosen in settings

- Type: proposal
- Status: resolved (2026-11-29)
- Evidence: Owner (2026-11-29): assistant settings accept one provider; people commonly hold
  several (OpenRouter, Anthropic, OpenAI, local servers) and expect to switch provider and model
  from the conversation, as in T3 Code's picker (providers on the side, models with search,
  reasoning level).
- Desired outcome: Administrators configure several providers, each with its key, server and
  allowed models; the conversation composer offers a searchable picker grouped by provider
  (with reasoning level where the model supports it), remembered per conversation. Keys stay
  bound to their provider and origin (AI-725 rule). API, MCP and CLI manage the list.
- Resolution: Amended SPEC-019, added expand-only migration `0015_assistant_connections.sql`
  with automatic rollback-safe migration from single-provider settings, per-connection encrypted
  keys and origin binding, connection CRUD/test routes, MCP tools, `@postdot/cli` connection
  commands (with minor changeset), updated Assistant/CLI/MCP/API reference docs, multi-provider
  settings UI with confirmation dialogs, and a searchable composer picker with provider rail and
  reasoning levels (en, fr, es, de). Validated on SQLite (45 passed), disposable PostgreSQL 18
  (21 passed including schema parity), Playwright `e2e/assistant-workspace.spec.ts --repeat-each=3`
  (33 passed), 16 visual captures (1440/390, light/dark, en/fr), and `bun run check:quick`.
  See [AI-731 worklog](worklogs/2026-11-29-AI-731.md).
- Related: SPEC-018, SPEC-019, ISSUE-232.

## [ISSUE-237] Disabling a platform application applies immediately without channel-impact confirmation

- Type: proposal
- Status: resolved (2026-11-29)
- Evidence: Sweep under ISSUE-234 (2026-11-29): in Settings, Installation, Platform setup
  (`apps/web/src/components/provider-application-settings-page.tsx`), clicking "Disable" on an
  active platform application calls `PATCH /api/provider-applications/:id` at once with no
  confirmation and without reporting how many connected channels depend on that application.
- Impact: An administrator can break new connections or token refreshes for active channels by
  clicking one button without knowing which channels are affected or how to undo the change.
- Desired outcome: Before disabling an active platform application, Studio checks and displays
  how many connected channels use it, explains the effect on existing and new connections and
  the way back (enabling it again), and asks for confirmation before saving.
- Resolution (2026-11-29): Added `GET /api/settings/provider-applications/:applicationId/usage`
  (`instance:admin`), client/CLI support (`settings provider-applications usage`), OpenAPI sync,
  and a confirmation dialog in `provider-application-settings-page.tsx` (en/fr/es/de) that shows
  connected channel count (with short project names or project count), publishing/reconnecting
  impact (or that nothing is affected when unused), and the way back. Verified on SQLite and
  PostgreSQL 18 (193 + 3 unit tests, 6 CLI tests), Playwright `--repeat-each=3` (9 passed), EN/FR
  screenshots, and `bun run check:quick`. See `.autonomos/worklogs/2026-11-29-ISSUE-237.md`.
- Related: ISSUE-234.

## [ISSUE-238] The page frame scrolls over the sticky header

- Type: bug
- Status: resolved
- Resolution: classic layout without floating frame; [worklog](worklogs/2026-11-29-ISSUE-238.md).
- Evidence: Owner screenshot on 0.1.0-alpha.11 (2026-11-29): while the window scrolls, the
  rounded frame of the page body passes over the header. `dashboard-shell.tsx` keeps window
  scrolling (ISSUE-224, owner choice) but draws an inset frame whose edge overlay
  (`data-dashboard-frame-edge`, `z-30`) sits above the sticky header (`z-20`) and moves with
  the page. Window scrolling and a floating inset frame fight each other; earlier fixes patched
  symptoms.
- Desired outcome: a classic layout that cannot overlap: sidebar, sticky opaque header with a
  bottom border, content flowing under it in the window scroll; no floating frame or edge
  overlay. Same for settings, the post page, the Assistant split view and phones.
- Rule: one scroll container per page and no decoration layered above sticky navigation.
