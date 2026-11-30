# PROJECT TASKS & ROADMAP

> **LEGEND**
> **Priority:** [🔴 Critical] [🟠 High] [🔵 Medium] [⚪ Low]
> **Complexity:** [S] Small (1h), [M] Medium (4h), [L] Large (1-2 days), [XL] Huge (Planning req.)
> **Status:** [ ] Todo, [/] In Progress, [x] Done, [!] Blocked

- [/] **[PUB-627]** Complete GitHub profile, application releases and clean-install acceptance `Priority: 🟠` `Complexity: L`
- [ ] **[CONTENT-764]** Delete posts locally: trash, restore, purge, retention setting, editor policy toggle, `publication:delete`, `post.deleted`/`post.restored` webhooks `Priority: 🟠` `Complexity: L` [ADR-107](decisions/ADR-107-deleting-posts.md)
- [ ] **[AI-761]** Assistant memory phase 1: store, Preferences page, admin settings, API/MCP/CLI and prompt injection `Priority: 🔵` `Complexity: L` [ADR-106](decisions/ADR-106-assistant-memory.md) [ISSUE-242](ISSUES.md#issue-242-assistant-memory-of-preferences)
- [ ] **[AI-762]** Assistant memory phase 2: remember/forget tools, confirm card with grounding and Undo, opt-in card `Priority: 🔵` `Complexity: L` Needs AI-761; ships with it. [ADR-106](decisions/ADR-106-assistant-memory.md)
- [ ] **[AI-763]** Project guidelines: editor with API/MCP/CLI, then Assistant-proposed additions via the card `Priority: 🔵` `Complexity: L` Proposals need AI-762. [ADR-106](decisions/ADR-106-assistant-memory.md) section 11

## Current direction

The current published image is `0.1.0-alpha.14` (`ef5c42743`, `RELEASE-747`), with native
AMD64/ARM64 upgrade and restoration acceptance from `0.1.0-alpha.13`, alongside `@postdot/cli`
`0.1.0-alpha.10`. It added Studio chrome and the floating Assistant launcher (`UX-742`), the
model picker and token usage (`ASSIST-951`), Assistant write scope and approvals
([ADR-105](decisions/ADR-105-assistant-scope-and-prompt-injection-defence.md), `AI-744`) and
the rich composer with inline images (`AI-742`). Distribution notices remain packaged; release
policy follows ADR-093 and `RELEASING.md`. Follow-ups: GitHub issues #78, #79 and #80.
UX-743 adds post-level Cancel all and Duplicate as draft; post deletion, no longer awaiting the
owner's decision (GitHub #91), follows the accepted [ADR-107](decisions/ADR-107-deleting-posts.md)
under CONTENT-764; platform removal is GitHub #94 and the platform-action parity audit #95.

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
