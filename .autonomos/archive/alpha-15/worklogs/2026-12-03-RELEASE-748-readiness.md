<!-- cspell:ignore fflate -->

# [RELEASE-748] Prepare Postdot 0.1.0-alpha.15

Outcome: Draft PR #143. Scope uses 29 first-parent merges from 34f02e62 to e192da18,
closed task entries and [release notes](../../../reviews/alpha-15-release-notes-draft.md).
Scope records include ADR-088 and ADR-106 through ADR-108, SPEC-013, SPEC-017 and SPEC-020.

Decisions:
- Route, CLI and MCP review covered platform writes, reads, comments, analytics, trash, memory,
  guidelines, YouTube and retention. Added CLI memory status and three CLI changesets. The
  plan yields CLI alpha.11 and n8n alpha.6. Changesets PR #96 refreshes after merge.
- Regenerated 40 product images, including the README composer image and 390 px views, in both
  themes. Guides have no embedded Studio captures to replace.
- Walked deployment and env examples, all three skills and helpers, README, homepage and FAQ,
  features/comparisons, clients and guides, upgrade workflows and qualification pins. Corrected
  the alpha.14 upgrade source and YouTube, analytics and engagement coverage. Published pins
  refer to alpha.14. Candidate digest pins follow publication under section 4.
- Closed five completed task records and archived 28 worklogs. SPEC-020 records implemented
  publishing scope and leaves future YouTube capabilities proposed.

Validation:
- CLI, MCP and release pins: 182 passing. API email: 18 passing. n8n build, lint and
  typecheck passed under Node 24.
- Docs build and screenshot generation passed. Both image widths and themes were inspected.
- Dependency audit: updated cross-spawn in both lockfiles, ws, Nodemailer and Fumadocs packages.
  Refreshed notice inventory and hash. Remaining Bun advisories: fflate, glob, js-yaml,
  minimatch and Zod. npm reports 19 high through development tooling and zero production.
  These remain alpha exceptions in #78. Dependabot alert 49 clears after its default branch scan.
- Draft opened early for the five production browser shards, editor lab, password reset,
  PostgreSQL and container recovery. Autonomos strict and repository diff checks passed.

Review: n8n trigger gained trash and removal events (changeset, test bound to server
events). CLI reference covers quotes, memory, guidelines and video retention.

Open: #113, #114, #135, #136 and #142 are follow-up work. #78 tracks breaking upgrades and
toolchain changes that need dedicated qualification. #138 tracks a CI-only editor retry.
Publication awaits final CI.
