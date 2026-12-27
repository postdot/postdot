---
name: 'postdot'
type: 'project'
status: 'active'
---

# AGENT CONTEXT: Postdot

## 🧠 Context & Objectives

Postdot is a lightweight, self-hosted orchestrator for multichannel publications.
It provides one source of truth for automated and manual destinations. It does not
replace project-specific communications repositories. Its optional assistant workspace
acts only through Postdot's own actions with approval for delivery changes, media on existing
posts and writes outside the projects in scope
([ADR-104](.autonomos/decisions/ADR-104-assistant-in-studio.md), [ADR-105](.autonomos/decisions/ADR-105-assistant-scope-and-prompt-injection-defence.md), [SPEC-019](.autonomos/specs/SPEC-019-assistant-workspace.md)).

- **Licensing:** Original Postdot code is AGPL-3.0-only with minimal third-party attribution; follow [ADR-086](.autonomos/decisions/ADR-086-agpl-only-distribution.md) for license review and distribution scope.
- **Naming, hosting, provider access, and publication scope:** Follow [SPEC-005](.autonomos/specs/SPEC-005-continuous-product-scope.md) for the Postdot naming/legacy-prefix boundary, `apps/docs` static hosting, self-hosted provider-access documentation, public readiness, publication history preservation, and repository hygiene.

## ⚙️ Workflow & Preferences

- **Commits:** Conventional Commits
- **Language:** English. Read `PERSONA.md` before writing prose for people.
- **Repository language:** Keep code, comments, Autonomos artifacts, and test
  descriptions in English. Non-English locales (`fr`, `es`, `de`, `it`, `pt`, `nl`, `pl`, `ja`, `zh`, `ko`, `id`, `ru`, `tr`, `vi`, `th`, `hi`, `pt-pt`, `ar`, `fa`, `ur`) belong only in
  translation catalogs, generated localization output, and localized documentation files
  (`*.<locale>.mdx` and `meta.<locale>.json` under `apps/docs/content/docs/`, see
  [ADR-113](.autonomos/decisions/ADR-113-documentation-localization.md)); run the CSpell spelling gate.
- **Protocol:** Follow `.autonomos/PROTOCOL.md` and the installed harness workflows. Keep task state in `.autonomos/TASKS.md` and session evidence in `.autonomos/worklogs/`.
- **Handoff:** End every completed pass with a concrete recommended next task, or state that none was identified so the owner can plan the next sprint.
- **Validation, integration cadence, and testing:** Follow [ADR-077](.autonomos/decisions/ADR-077-two-validation-obligations.md) for local integration into `main`, proportionate validation, browser modes (`/editor-lab` vs `POSTDOT_E2E_PRODUCTION_WEB=true`), documentation-only changes, flake investigation, and evolving test assertions.
- **Tests and delivery:** [postdot-testing](.agents/skills/postdot-testing/SKILL.md) and [postdot-delivery](.agents/skills/postdot-delivery/SKILL.md); run `bun run verify:changed` before every push.
- **Engineering operating model, batching, dependencies, parallel agents, and decision discipline:** Follow [SPEC-002](.autonomos/specs/SPEC-002-engineering-operating-model.md) for work batching, prerelease/Bun dependency maintenance, `postdot.code-workspace` and `Dockerfile` manifest updates, the Parallel Agent Protocol (work directly in parent unless delegated, canonical checkout on `main`, isolated worktree dependencies), and decision discipline.
- **Public documentation:** Use `.agents/skills/postdot-writing/SKILL.md` for authored reader-facing documentation. Use `.agents/skills/postdot-fumadocs/SKILL.md` when changing its MDX presentation, navigation or generation. These project skills coordinate the installed writing skills; routine worklogs and generated endpoint files are not prose-rewrite targets. Public documentation is authored only under `apps/docs/content/docs/`; do not recreate a root `docs/` tree in parallel. Keep development state in Autonomos and distribution notices in root `licenses/`. Treat archived material as dated evidence, not current authority.
- **Design and experience:** Read [ADR-103](.autonomos/decisions/ADR-103-studio-experience-principles.md), then `DESIGN.md` and `.autonomos/specs/SPEC-010-web-experience-standard.md`, before changing a user-facing surface; ADR-103 outranks older surface rules. Studio shows user vocabulary (Post, Channel, Channel version, Content rules), never storage terms, and never shows or accepts JSON. When one option is clearly better under these criteria, decide and implement it; escalate only a genuinely open choice, with concrete alternatives and a recommendation. Judge a change by rendering it with realistic data: several channels, one post fanned out, long names, both themes, 1440 and 390 px. A passing test or a satisfied local rule is not evidence that a surface is good; when a rule makes the product worse, report it and propose its revision instead of complying. Governing values: intuitiveness, modernity, performance, completeness. Review with `postdot-experience-review`; keep unresolved findings in `.autonomos/reviews/`.
- **Tooling:** Prefer the `@tala-tools/*` packages already used by the surrounding projects; improve a shared tool when a missing capability belongs there.
- **Skills maintenance:** Periodically run `npx skills update`, review changes and use Solar's catalog to choose icons.

## 🏗 Stack & Architecture

- **Tech:** Bun, Turborepo, TypeScript, Elysia 2 beta (API), Bun SQLite or PostgreSQL behind Postdot's persistence port, Better Auth, React 19, TanStack Router, Vite, Tailwind CSS, shadcn/ui with Base UI, Host Grotesk, and Solar Icons React v2 Linear
- **Patterns:** The integrated deployment serves API, Studio, scheduler and worker; optional database topology follows ADR-097. [ADR-098](.autonomos/decisions/ADR-098-optional-studio-and-client-authentication.md) governs optional Studio serving and client authentication boundaries. Domain logic stays in `packages/core`.
- **Authentication boundary:** Better Auth authenticates people into Postdot with email and password, passkeys, two-factor authentication and optional OpenID Connect single sign-on ([SPEC-015](.autonomos/specs/SPEC-015-sign-in-options-for-self-hosting.md)). Publisher OAuth is separate: it connects channels, never signs people in.
- **Publisher ownership:** Workspace-owned channels, profiles, publishers, connections and credentials with explicit project attachments per [ADR-095](.autonomos/decisions/ADR-095-workspace-channels-and-project-attachments.md) and [SPEC-009](.autonomos/specs/SPEC-009-shared-channel-workflows.md); every new project belongs to a workspace, and connecting actors provide audit attribution rather than personal secret ownership.

## 📁 Key Directories

| Path                    | Description                                                       |
| ----------------------- | ----------------------------------------------------------------- |
| `apps/api/`             | Elysia API process                                                |
| `apps/web/`             | React 19 + TanStack Router Vite SPA                               |
| `apps/extension/`       | Browser extension: Studio beside a page, where the Assistant acts |
| `packages/core/`        | Framework-independent domain model                                |
| `packages/image-model/` | Image editor document and geometry, for Studio and the app        |
| `packages/post-look/`   | How each network draws and counts a post, for Studio and the app  |
| `packages/db/`          | Persistence port, SQLite/PostgreSQL adapters, migrations          |
| `packages/media/`       | Narrow object-storage contract and Bun local/S3 adapters          |
| `packages/auth/`        | Better Auth configuration and database adapter boundary           |
| `packages/oauth/`       | OAuth protocol mechanics for publisher-channel connections        |
| `.autonomos/specs/`     | Draft and accepted product or engineering target state            |
| `.autonomos/decisions/` | Proposed and accepted technical decision records                  |
| `.autonomos/`           | Agent Protocol files, task board, and worklogs                    |

## ⚠️ Known Constraints

- Do not add Redis, Temporal, Elasticsearch, microservices, multiple workers, or horizontal scaling without a demonstrated need.
- Preserve the distinctions `Post` / `Publication` and `Channel` / optional `Publisher`; a manual channel is a normal channel without a publisher.
- Avoid universal database and plugin abstractions until a real boundary requires them.
- Do not accept placeholder, skipped, or weakened checks on a product-critical path; consult `.autonomos/specs/SPEC-002-engineering-operating-model.md` for the risk-first milestone order.
