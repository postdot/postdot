# PROJECT TASKS & ROADMAP

> **LEGEND**
> **Priority:** [🔴 Critical] [🟠 High] [🔵 Medium] [⚪ Low]
> **Complexity:** [S] Small (1h), [M] Medium (4h), [L] Large (1-2 days), [XL] Huge (Planning req.)
> **Status:** [ ] Todo, [/] In Progress, [x] Done, [!] Blocked

- [x] **[SERVICES-5]** Invited Slack channels for project sources ([ADR-128](decisions/ADR-128-slack-project-channels.md))
- [x] **[SERVICES-4]** Google Drive files for project sources ([ADR-127](decisions/ADR-127-google-drive-project-files.md))
- [x] **[SERVICES-3]** Connect GitHub, Notion and networks from a project or a conversation ([ADR-126](decisions/ADR-126-connections-in-a-conversation.md))

- [x] **[SERVICES-2]** Selected Notion pages for project sources ([ADR-125](decisions/ADR-125-notion-project-pages.md))
      [Worklog](worklogs/2027-01-01-SERVICES-2.md)

- [x] **[SERVICES-1]** Private GitHub repositories for project sources ([ADR-124](decisions/ADR-124-project-services.md))
      [Worklog](worklogs/2027-01-01-SERVICES-1.md)

- [x] **[BOTS-INTERFACES]** Bots in the API reference, MCP and CLI
      [Worklog](worklogs/2026-12-31-BOTS-INTERFACES.md)

- [x] **[SOURCES-3]** Project sources in Studio and on the phone, "It is ours", the pages behind an answer and the new results chart ([ADR-119](decisions/ADR-119-project-sources.md)) `Priority: 🟠` `Complexity: L`
      [Worklog](worklogs/2026-12-30-SOURCES-3.md)

- [/] **[RELEASE-1007]** Prepare Postdot 0.14.0 and stop before publishing `Priority: 🔴` `Complexity: M`
  [Worklog](worklogs/2026-12-27-RELEASE-1007.md)

- [/] **[RELEASE-1006]** Publish Postdot 0.13.0 `Priority: 🔴` `Complexity: M`
  [Worklog](worklogs/2026-12-26-RELEASE-1006.md)

- [/] **[MOBILE-013]** The phone app close to Studio, installed from an APK, with what only a phone can do; order and gaps in [SPEC-025](specs/SPEC-025-release-0-13.md) `Priority: 🔴` `Complexity: XL`

- [/] **[ASSIST-EVAL]** Free models on real Studio tasks: tools and instructions corrected, one model recommended; left to measure when the free quota allows: the models that were refusing and `tab_read` against `browser_read`. [Evaluation](reviews/2026-12-26-assistant-free-models.md) `Priority: 🔵` `Complexity: M`

- [ ] **[STUDIO-COLOR]** Give Studio more color and warmth without noise; start with mockups for the owner, who finds it correct but austere `Priority: 🔵` `Complexity: L`

- [ ] **[SITE-CONTENT]** Blog, Alternatives and Product pages are thin: agree on their purpose with the owner, then a plan for content and upkeep `Priority: 🔵` `Complexity: L`

- [/] **[STUDIO-REVIEW]** Review of the whole Studio by use, screen by screen, distrusting existing code: findings, causes and order in [the review](reviews/2026-12-23-studio-review.md); shared live connection between tabs done `Priority: 🔴` `Complexity: XL`

- [/] **[GENIMG-1]** AI image generation Phase 1: migration 0097 (media provenance, leased `media_generation_jobs` with submission fence, monthly image cap), media generation store, Labs-gated `generate_image` assistant tool on `pi-ai` with approval and automation refusal `Priority: 🟠` `Complexity: L`

- [/] **[RELEASE-1004]** Track D: native parallel multi-platform container release, each platform built on its native runner and pushed by digest, then merged into the version tag before the GitHub Release `Priority: 🔵` `Complexity: S`

- [/] **[ARCHIVE-UI-1]** Studio project archives: download and import a project archive from Project settings, on the #571 API `Priority: 🟠` `Complexity: M`

- [/] **[DOCS-709]** Add upgrade, troubleshooting and browser service guidance for self-hosting `Priority: 🔵` `Complexity: M`

- [/] **[TELEMETRY-1]** Cloudflare Worker receiver for telemetry pulses (`services/telemetry`)
  [Worklog](worklogs/2026-12-11-TELEMETRY-1.md)

- [/] **[RELEASE-1003]** Prepare Postdot 0.8.0: baseline PR #513 first, then release branch with notes from 0.7.0; stop before publication for the orchestrator `Priority: 🟠` `Complexity: M`
  [Worklog](worklogs/2026-12-18-RELEASE-1003.md)

- [/] **[RELEASE-1001]** Prepare Postdot 0.6.0: dependency baseline PR first, then release branch with notes from 0.5.0; stop before publication for the owner go `Priority: 🟠` `Complexity: M`
  [Worklog](worklogs/2026-12-12-RELEASE-1001.md)
- [/] **[PUB-628]** Redesign the public homepage first screen as a product hero `Priority: 🟠` `Complexity: M`

- [/] **[RELEASE-1000]** Prepare Postdot 0.5.0 (PR #274) `Priority: 🟠` `Complexity: M`
  [Worklog](worklogs/2026-12-10-RELEASE-1000.md)

- [/] **[PUB-627]** Complete GitHub profile, application releases and clean-install acceptance `Priority: 🟠` `Complexity: L`

- [/] **[QA-001]** Batch A: first-run checklist follows the user in-context, channel target naming, phone drawer close, workspace-scoped Projects header `Priority: 🟠` `Complexity: L`

- [/] **[WEB-588]** Clarify Connect your agent wizard and API key rows `Priority: 🟠` `Complexity: M`

## Current direction

The current published image, its packages and migrations are the first section of the release
record. Each release is covered in the [release record](<../apps/docs/content/docs/(self-hosting)/(deployment)/releases.mdx>).
Release policy follows ADR-093 and `RELEASING.md`. Follow-up: GitHub issue #78.

Delivered feature specs now on `main`: workspace-owned shared channels
([ADR-095](decisions/ADR-095-workspace-channels-and-project-attachments.md),
[SPEC-009](specs/SPEC-009-shared-channel-workflows.md)), unified post composer
([SPEC-013](specs/SPEC-013-one-post-composer.md)), signed project webhooks
([SPEC-014](specs/SPEC-014-project-events-and-webhooks.md)), two-factor/passkeys/OIDC sign-in
([SPEC-015](specs/SPEC-015-sign-in-options-for-self-hosting.md); follow-ups in `ISSUE-219`),
Diagnostics and OpenTelemetry ([SPEC-016](specs/SPEC-016-diagnosing-a-running-installation.md)),
and the Studio assistant workspace ([ADR-104](decisions/ADR-104-assistant-in-studio.md),
[SPEC-018](specs/SPEC-018-assistant-in-studio.md) steps 1-2,
[SPEC-019](specs/SPEC-019-assistant-workspace.md) steps 1-4).

Production realtime uses TanStack Query with authenticated SSE invalidation and the durable
server journal ([ADR-047](decisions/ADR-047-evaluate-reactive-client-data-layer.md),
[ADR-050](decisions/ADR-050-post-commit-project-realtime-signal.md)). Foundation maintenance
follows [ADR-092](decisions/ADR-092-propose-foundation-release-baseline.md). The anonymous
login entry meets the 180 KiB JavaScript budget under WEB-587; build CI guards it.

Calendar, Queue, route, responsive and visual contracts follow
[ADR-057](decisions/ADR-057-propose-route-information-architecture.md),
[ADR-032](decisions/ADR-032-use-project-timezone-for-civil-scheduling.md),
[ADR-070](decisions/ADR-070-calendar-reading-history-policy.md),
[ADR-073](decisions/ADR-073-in-cell-calendar-actions-and-sticky-time-gutter.md),
[ADR-103](decisions/ADR-103-studio-experience-principles.md), `SPEC-010` and `DESIGN.md`.

Access and recovery follow [ADR-061](decisions/ADR-061-human-account-and-instance-access-policy.md),
[ADR-063](decisions/ADR-063-adopt-better-auth-access-plugins.md),
[ADR-064](decisions/ADR-064-clean-development-access-baseline.md) and
[ADR-066](decisions/ADR-066-smtp-auth-email-delivery.md); user-owned API keys inherit live
access with explicit action ceilings (see
[authentication reference](../apps/docs/content/docs/reference/authentication.mdx) and ADR-012).
Channel editing follows the
[channel profiles guide](<../apps/docs/content/docs/(guides)/(studio)/channels.mdx>).

Runtime and recovery follow [operations](<../apps/docs/content/docs/(self-hosting)/(operations)/operations.mdx>),
[architecture](<../apps/docs/content/docs/(developers)/(architecture)/architecture.mdx>),
[ADR-089](decisions/ADR-089-explicit-sqlite-wal-policy.md) and
[ADR-090](decisions/ADR-090-bounded-project-effects-and-renewal.md): restore requires
quiescence and explicit recovery acknowledgement, and `ISSUE-127` retains the unaccepted
kernel-lock alternative. Project/workspace retirement follows
[ADR-094](decisions/ADR-094-project-and-workspace-lifecycle.md).

Current evidence exceptions: WORK-07 has child execution proofs while ADR-009 retains an
umbrella closure condition; DESIGN-97 is closed while its worklog lacks validation evidence.
Reconcile both before relying on them as complete. Recurring provider validation remains under
`ISSUE-021`; historical successes authorize no new effects.

## Deferred backlog

- [ ] **[UX-283]** Specify and implement animated attachments for supported destinations `Priority: 🔵` `Complexity: L` — Owner-deferred until core workflows are ready; contracts first, no GIF-editor substitute. [Criteria](archive/worklogs-format-1/2026-10-03-UX-286-gif-deferral.md).

- [ ] **[UX-287]** Reassess external GIF catalogs after core workflow readiness `Priority: 🔵` `Complexity: M` — Owner-deferred; needs provider terms fit for self-hosting; no registration or contact authorized. [Criteria](archive/worklogs-format-1/2026-10-03-UX-286-gif-deferral.md).

- [ ] **[AI-745]** Add Assistant policy, quotas and audit trail after organization-provided models ship `Priority: ⚪` `Complexity: L` [ISSUE-240](ISSUES.md#issue-240-assistant-policy-and-usage-controls)

- [ ] **[AI-746]** Quarantine fetched content before Assistant use `Priority: ⚪` `Complexity: L` [ISSUE-241](ISSUES.md#issue-241-quarantine-fetched-content-before-assistant-use)
