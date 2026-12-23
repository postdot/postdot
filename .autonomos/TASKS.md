# PROJECT TASKS & ROADMAP

> **LEGEND**
> **Priority:** [🔴 Critical] [🟠 High] [🔵 Medium] [⚪ Low]
> **Complexity:** [S] Small (1h), [M] Medium (4h), [L] Large (1-2 days), [XL] Huge (Planning req.)
> **Status:** [ ] Todo, [/] In Progress, [x] Done, [!] Blocked

- [/] **[STUDIO-REVIEW]** Review of the whole Studio by use, screen by screen, distrusting existing code: findings, causes and order in [the review](reviews/2026-12-23-studio-review.md); shared live connection between tabs done `Priority: 🔴` `Complexity: XL`

- [x] **[EDITOR-3]** Image editor tools: crop rebuilt inside the editor (zriz removed), brightness, contrast, saturation and warmth, blurred or pixelated areas, 35 fonts served by Postdot and loaded on demand; code grouped as model, canvas and panels. Evidence: [worklog](worklogs/2026-12-23-EDITOR-3.md) `Priority: 🟠` `Complexity: L`

- [x] **[EDITOR-2]** Image editor rebuilt around one document model: every element is an object, one painter for screen and export (Konva removed), reversible crop, full color picker, Escape that steps back and never closes, guarded exit, version 1 documents upgraded on open. Evidence: [worklog](worklogs/2026-12-23-EDITOR-2.md) `Priority: 🟠` `Complexity: L`

- [/] **[GENIMG-1]** AI image generation Phase 1: migration 0097 (media provenance, leased `media_generation_jobs` with submission fence, monthly image cap), media generation store, Labs-gated `generate_image` assistant tool on `pi-ai` with approval and automation refusal `Priority: 🟠` `Complexity: L`

- [x] **[ASTRA-091]** Astra 0.9.0 technical consolidation: MCP text-only catalog excludes the binary ZIP download, project archive import gets one honest 128 MiB binary ceiling (JSON base64 kept for small archives), Studio Diagnostics pages problems by cursor, Docker healthcheck respects `PORT`, MCP response reads are bounded, and CLI `exports download` refuses to overwrite without `--force` `Priority: 🟠` `Complexity: M` Completed: 2026-12-20

- [/] **[RELEASE-1004]** Track D: native parallel multi-platform container release, each platform built on its native runner and pushed by digest, then merged into the version tag before the GitHub Release `Priority: 🔵` `Complexity: S`

- [x] **[MOBPUB-1]** Mobile publication sheet: pressable queue and calendar rows, copy channel text, mark published with undo, reschedule, cancel and retry `Priority: 🟠` `Complexity: M` Completed: 2026-12-15 (PR #426)

- [x] **[MOBDESIGN-1]** Mobile design debt: bundled Host Grotesk via expo-font, keyboard avoidance on sign-in, Compose and Approvals, labelled date and time pickers in Compose and Approvals with the project zone labelled when offsets differ, minimal copy in en/fr/de/es/it, per-surface load errors, one primary approval action with rejection in a dialog, and the channel platform mark in queue rows from the summary profile id `Priority: 🟠` `Complexity: M` Completed: 2026-12-15 (PR #426)

- [x] **[MOBSEC-1]** Mobile companion security fixes (https default, request timeouts, session expiry, local cleartext) and upload image metadata stripping `Priority: 🟠` `Complexity: M` Completed: 2026-12-15 (PR #425)

- [x] **[MOBILE-I18N-1]** Mobile reaches the same 21 interface languages as Studio and Docs, with right-to-left layout for Arabic, Persian and Urdu `Priority: 🟠` `Complexity: L` Completed: 2026-12-15 (PR #420)

- [x] **[UX-958]** Studio audit, vocabulary and copy: one written glossary, catalog rewrites, both fields marked on a refused sign-in `Priority: 🟠` `Complexity: M` Completed: 2026-12-15 (PR #422)

- [x] **[UX-959]** Studio audit, page anatomy: one header, one dialog, one empty state, one toolbar, one button scale and one time format `Priority: 🟠` `Complexity: L` Completed: 2026-12-15 (PR #423)

- [x] **[UX-960]** Studio audit, navigation: one sidebar with a footer, one breadcrumb scope control, a smaller phone header `Priority: 🟠` `Complexity: L` Completed: 2026-12-15 (PR #430)

- [x] **[UX-961]** Studio audit, calendar: the month fits the window, every entry carries its time, past days are muted `Priority: 🟠` `Complexity: L` Completed: 2026-12-15 (PR #427)

- [x] **[UX-962]** Studio audit, composer: labelled channels, an honest preview, one counter, a schedule default that is never overdue `Priority: 🟠` `Complexity: M` Completed: 2026-12-15 (PR #429)

- [x] **[UX-963]** Studio audit, queue: dense rows that lead with their state, one state name, history kept findable `Priority: 🟠` `Complexity: M` Completed: 2026-12-15 (PR #431)

- [x] **[UX-964]** Studio audit, publication page: one save that means something, the next step first, diagnostics out of the way `Priority: 🟠` `Complexity: L` Completed: 2026-12-15 (PR #432)

- [x] **[UX-965]** Studio settings and administration: a settings page per scope, one people page, confirmations that speak about publications and people `Priority: 🟠` `Complexity: L` Completed: 2026-12-15 (PR #433)

- [x] **[UX-966]** Studio channels and media: one status component, one list surface, the setup requirement stated before creation `Priority: 🟠` `Complexity: L` Completed: 2026-12-15 (PR #434)

- [x] **[UX-967]** Studio performance page: one filter bar, one empty state, the platform limit stated once `Priority: 🔵` `Complexity: S` Completed: 2026-12-15 (PR #436)

- [x] **[UX-968]** Studio loading states: one skeleton primitive instead of the painted `Loading…` lines `Priority: 🔵` `Complexity: M` Completed: 2026-12-15 (PR #435)

- [x] **[UX-969]** Studio channel configuration: content rules with one save, posting limits with units and a real timezone picker, one media entry point `Priority: 🟠` `Complexity: L` Completed: 2026-12-15 (PR #434)

- [x] **[UX-970]** Studio coherence pass after the audit lots: six regressions the lots themselves introduced, found by a rendered audit of HEAD `Priority: 🟠` `Complexity: L` Completed: 2026-12-15 (PR #439, #440, #441)

- [x] **[BUILD-1]** The edge container image publishes again: the 30 s `open` deadline inside `@lix-js/sdk` aborted the paraglide compile on a cold build, freezing `ghcr.io/postdot/postdot:edge` at `1a4c78c4` for 15 consecutive runs `Priority: 🔴` `Complexity: M` Completed: 2026-12-15 (PR #438)

- [x] **[MOBILE-QA-2]** Render the mobile app on a real device: Arabic, Persian and Urdu right-to-left layout, the publication sheet gestures, and the composer above the keyboard `Priority: 🟠` `Complexity: S` Completed: 2026-12-16 (PR #457; keyboard-open visual still needs a physical-device pass, emulator IME ANRs on every attempt)

- [x] **[MEDIA-STRIP-2]** `packages/db` strips image metadata after the first `put`, so raw bytes sit in storage between upload and finalize. Move the strip ahead of the write `Priority: 🔵` `Complexity: M` Completed: 2026-12-16

- [x] **[E2E-EDITOR-1]** Two browser scenarios still fill a ProseMirror composer through the DOM selection (`editor-composer-pilot.spec.ts`, `realtime-automatic-acceptance.spec.ts`). Use `replaceComposerText` there too `Priority: ⚪` `Complexity: S` Completed: 2026-12-16

- [x] **[CSV-101]** Bulk CSV export of project publications, an import template and a `export-csv` CLI command, with formula-injection neutralization `Priority: 🔵` `Complexity: M` Completed: 2026-12-15 (PR #424)

- [x] **[NOSTR-1]** Nostr publishing channel: NIP-01 package, connect route, worker adapter, MCP and CLI parity, Studio surface, an English setup guide whose sidebar entry is named in all 21 locales `Priority: 🟠` `Complexity: L` Completed: 2026-12-15 (PR #421)

- [x] **[NOSTR-2]** Nostr relay address pinning: the WHATWG WebSocket API cannot pin the connection to the resolved address, so the private-range check before the handshake and after it is the only guard. Named residual of PR #421. Closed by the `ws` client's own lookup: the destination is resolved and judged before any socket exists, and the socket is pinned to that verified address `Priority: 🔵` `Complexity: M` Completed: 2026-12-16 (PR #452)

- [x] **[MEDIA-STRIP]** Strip image metadata on every server-side upload through the existing `packages/media` stripper `Priority: 🟠` `Complexity: M` Completed: 2026-12-15 (PR #428)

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

- [x] **[QA-340]** Fix round-3 QA minor findings (journeys and settings) `Priority: 🔵` `Complexity: M`

- [x] **[QA2-PUB]** Publishing QA round 2 residuals: PUB-01, PUB-05, PUB-08, PUB-10, PUB-11, PUB-16, PUB-17, PUB-18, PUB-19, PUB-20, PUB-21, QA2-publishing-01, QA2-publishing-02 `Priority: 🟠` `Complexity: L`

- [x] **[QA3-JOURNEYS]** Round 3 journey majors: one post per composition when a composer autosave draft is saved, scheduled or published (journeys-01), and project zone label shown whenever its offset differs from the viewer zone (journeys-02, PUB-05) `Priority: 🟠` `Complexity: M`

- [/] **[QA-001]** Batch A: first-run checklist follows the user in-context, channel target naming, phone drawer close, workspace-scoped Projects header `Priority: 🟠` `Complexity: L`

- [x] **[QA-SETTINGS-R2]** Round-2 settings batch C follow-up: shared secret box against copy-error collapse, one save pattern and telemetry status on Installation General, shown-once key drops on leave, wizard reasons and check stamps, density tooltips, /settings short address `Priority: 🟠` `Complexity: M`

- [x] **[QA-SETTINGS-R3]** Fix phone-width dead taps (settings-29) and shown-once secrets surviving reload (settings-10, invite link) `Priority: 🟠` `Complexity: M` Completed: 2026-12-12
      [Worklog](worklogs/2026-12-12-QA-SETTINGS-R3.md)

- [x] **[WEB-288]** Trim verbose Studio copy: minimum settings text, tooltip detail, popover hierarchy, copy-length guardrail `Priority: 🟠` `Complexity: M`
      [Worklog](worklogs/2026-12-11-WEB-288.md)

- [x] **[WEB-608]** Support SVG website icons in the identity image importer and ship raster icons from the public site `Priority: 🔵` `Complexity: M`
      [Worklog](worklogs/2026-12-11-WEB-608.md)

- [x] **[WEB-610]** Quiet telemetry setting, bare Solar glyphs, last-project root redirect
      [Worklog](worklogs/2026-12-11-WEB-610.md)

- [/] **[WEB-588]** Clarify Connect your agent wizard and API key rows `Priority: 🟠` `Complexity: M`

- [x] **[BROWSER-323]** Show every popup window as a tab and present a normal desktop Chrome `Priority: 🟠` `Complexity: L`
      [Worklog](worklogs/2026-12-11-BROWSER-323.md)

- [x] **[DOCS-962]** Split Assistant setup guidance from the Studio guide and repair related references `Priority: 🔵` `Complexity: M` `Completed: 2026-12-12`
      [Worklog](worklogs/2026-12-12-DOCS-962.md)

## Current direction

The current published image is `0.4.0` (`3579ca20`, RELEASE-998), with `@postdot/cli`
`0.3.0` and `@postdot/n8n-nodes-postdot` `0.1.1`: the completed Assistant browser in Labs,
shared Assistant conversations with project memory, and migrations 0043 to 0049. Each
release is covered in the [release record](<../apps/docs/content/docs/(self-hosting)/(deployment)/releases.mdx>).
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
