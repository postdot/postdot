---
name: postdot-release
description: Release Postdot from "main is ready" to "installed and announced" in one release pull request, with release:preflight checks, upgrade acceptance before publishing and an owner approval point.
metadata:
    short-description: Run a Postdot release end to end
---

# Postdot release

Use this skill for every Postdot release: the container image, its GitHub Release, the
`@postdot/cli` and `@postdot/n8n-nodes-postdot` packages, and every page, skill and pin
that names them. Follow the steps in order. A step is done when its verification passes,
not when its edit is made.

Each step is marked:

- **script**: `bun run release:preflight` checks it; the check id is given.
- **manual**: an agent does and verifies it by reading or running what is named.
- **owner**: only the owner can do it (GitHub settings without an API, approval to
  publish). Ask with what to do and where, then wait.

## Why releases went wrong before

Read this once; each line is a step below.

- Upgrade acceptance ran only inside "Publish container release", so alpha.15 failed at
  publication on a new additive editor field (`remoteRemoval`) and needed a fix pull
  request, then a pins pull request. CI now runs it on every pull request that touches
  migrations, server code or the image, and on every release branch.
- Each release needed four pull requests (prep, late fix, pins, Changesets). Versioning
  and pins now land in the release pull request itself.
- The Changesets bot pull request had its CI runs held in "action_required" because
  GitHub holds `pull_request` runs triggered by `github-actions[bot]` (pushes made with
  `GITHUB_TOKEN`) for a maintainer's approval. The bot no longer opens a pull request.
- Things nobody checks drift: the install guide named the alpha.14 source next to the
  alpha.15 image, and the GitHub organization kept the old logo. Pins and brand are now
  checked by the preflight.

## Before you start

- Read `RELEASING.md` (policy: when to release, what blocks a release) and
  [references/surfaces.md](references/surfaces.md) (where the product is described).
- `git fetch origin --tags`. The previous release is the newest section with a digest in
  `apps/docs/content/docs/(self-hosting)/(deployment)/releases.mdx`; its tag is
  `v<previous>`.
- Pick the version: the next `0.1.0-alpha.N` during the alpha.
- `git switch -c release/<version> origin/main`. The branch name matters: CI always runs
  upgrade acceptance on `release/*`, and only `release/<version>` can be published before
  it merges.
- Open the pull request as a draft as soon as the scope is settled, so the long CI suites
  run while you work. Record the work in an Autonomos task and worklog.

## Checklist

### 1. Scope and changelog (manual, script `release.notes`)

1. List what changed: `git log --first-parent --oneline v<previous>..origin/main` and
   `gh pr list --state merged --base main --search "merged:>=<date of v<previous>>"`.
   Read the specs and decision records added since then.
2. Close open GitHub issues the release fixes, with a comment naming the pull requests.
3. Add a `## <version>` section at the top of `releases.mdx`, copying the shape of the
   previous one, with `Manifest digest: \`pending\``, `[Matching source](.../tree/pending)`
   and `[Publication and native acceptance](pending)`. Write the user-facing changes and an
   `### Upgrade from <previous>` section naming the migration range and any breaking change.

Verify: `bun run release:preflight --version <version>` shows `release.notes` passing.
`release.notes-migrations` passes when the notes name the first and last new migration.

### 2. Migrations (script `migrations.*`, manual)

- `migrations.sequence`: files in `packages/db/migrations/` are numbered from 0000 with no
  gap or duplicate.
- `migrations.engines`: every file has `-- postdot:` sections; `sqlite` and `postgres`
  come in pairs, otherwise the SQL is `common`.
- `migrations.no-seed`: new migrations insert no rows (`INSERT ... VALUES`). Rows the
  server needs are recorded at runtime, so restores and engine transfers stay empty.
- Manual: CI jobs "Unit tests on PostgreSQL" (schema parity, profile transfer) and
  "Production image backup and restore" passed on the release head.

### 3. Upgrade acceptance against the previous release, before publishing (CI, manual)

The CI job "Upgrade from the previous release" builds the image and runs
`scripts/production-container-upgrade.py` against the digest pinned in that script (the
previous release). It runs on every pull request that touches migrations, `apps/api`,
`packages/core`, `packages/auth`, the image or the script, and always on `release/*`.

- When a server response gains a field, the comparison in `comparable()` must assert it
  explicitly at its neutral value for upgraded data (as done for `remoteRemoval` and
  `executionMode`); never drop strict comparison of existing fields.
- Locally: `docker build -t postdot:candidate . && python3
  scripts/production-container-upgrade.py --image postdot:candidate`.
- Native ARM64: run the "Container candidate" workflow on `release/<version>` when the
  image or its base changed.

Verify: script `ci.head` passes (all CI jobs and the upgrade job succeeded on the head).

### 4. API, OpenAPI, CLI, MCP and n8n (manual, script `changesets.*`, `docs.clients`)

1. Compare the OpenAPI document of the previous image with the candidate
   (`/openapi/json` on both, or `bun apps/api/src/openapi-export.ts <file>` on each
   checkout). For each operation a person or agent would use, the CLI has a command and
   MCP has a tool (MCP derives tools from OpenAPI; check names and descriptions). Close
   gaps or file an issue with the reason.
2. `changesets.coverage`: CLI, n8n or API source changed since `v<previous>` and at least
   one changeset was added.
3. Version the packages in this pull request: `bun run release:version`, review
   `integrations/*/package.json` and `CHANGELOG.md`, commit. `changesets.versioned` then
   passes. Name the new versions in the release notes (`release.notes-packages`):
   "This release ships with `@postdot/cli` `X` and `@postdot/n8n-nodes-postdot` `Y`."
4. `docs.clients`: when `packages/cli` changed, the CLI reference or
   `integrations/cli/README.md` changed too. Read them against the new commands.

### 5. Skills (script `skills.api`, manual)

When the API or MCP changed, `skills/postdot/` (SKILL.md and `references/`) describes the
new operations and what API keys can do. Read `skills/postdot-self-host` and
`skills/postdot-troubleshoot` against new variables and failure modes.

### 6. Documentation (manual, script `docs.self-hosting`)

Walk [references/surfaces.md](references/surfaces.md): self-hosting (installation,
upgrades, backup, transfer, reverse proxy), the API reference, client references, guides,
README, homepage, feature and comparison pages. Search the repository for the previous
version string, removed features and renamed labels. Retake screenshots with
`bun run screenshots` when the Studio changed visibly (1440 and 390 px, both themes).

### 7. Dependencies and notices (manual)

`bun outdated`, `npm outdated` in `integrations/`, open Dependabot alerts, `bun audit` and
`npm audit` in `integrations/`. Record accepted alpha advisories in the worklog. Regenerate
`THIRD_PARTY_NOTICES.md` and `licenses/` when a production dependency changed.

### 8. Pins, README and install snippets (script `pins.current`, `npm.pins`)

Before publication every pin names the previous release; `release:pins` moves them in step
12. `pins.current` covers image tags, digests and source commits in compose examples,
deployment guides, skills, scripts and workflow `previous_image` defaults. `npm.pins`
checks that the CLI reference and `scripts/qualify-public-cli.ts` name npm `latest`.
Manual: README install snippet and any version you find with
`git grep -n "<previous version>"` outside history.

### 9. GitHub metadata and brand (script `github.*`, owner)

- `github.repository` and `github.organization`: description, homepage, topics, website
  match `.github/release-metadata.json`. Fix drift with `gh repo edit` when the file is
  right, or update the file when the product changed (owner approval for wording).
- `github.brand`: fails when the brand assets listed in `.github/release-metadata.json`
  changed since the owner last confirmed the organization avatar and the repository
  social preview. **Owner**: GitHub has no API for either. Ask the owner to upload the
  current mark at `https://github.com/organizations/postdot/settings/profile` (avatar)
  and in the repository Settings, General, Social preview. After they confirm, run
  `bun run release:preflight --confirm-brand` and commit the file.
- When the brand changed, also check the docs site icon, Open Graph images
  (`apps/docs/scripts/generate-og-material.ts`), the n8n node icons and the README.

### 10. Autonomos upkeep (manual)

Run the Autonomos `reconcile` workflow: archive closed tasks and worklogs, keep
`ISSUES.md`, `TASKS.md` and worklogs within budget, update spec and decision status.

### 11. Preflight and owner approval (script, owner)

1. `bun run release:preflight --version <version>` passes every check except
   `github.brand` while the owner has not confirmed it. Paste the table in the pull
   request.
2. **Owner approval point.** Mark the pull request ready and ask the owner to approve the
   publication, with: version, scope summary, migrations, package versions, accepted
   advisories, known risks, the preflight table and the head SHA. Publish nothing before
   an explicit approval of that SHA.

### 12. Publish (manual, after approval)

1. Run "Publish container release" from `main` with `image_tag` = version, `source_sha`
   = the approved release pull request head, the release notes paragraph, the previous
   digest (the default) and the visibility acknowledgement:
   `gh workflow run container-release.yml --ref main -f image_tag=<version> -f
   source_sha=<sha> -f release_notes="<text>" -f public_visibility_acknowledged=true`.
   Its preflight accepts the head of the open `release/<version>` pull request when that
   commit passed CI and contains `origin/main`.
2. If acceptance fails, nothing was published: fix it on the branch, get CI green and the
   owner's approval of the new SHA, and rerun.
3. On success, take the digest from the run summary and pin it in the same pull request:
   `bun run release:pins --version <version> --digest sha256:<...> --source <sha> --run
   <run URL>`. It fills the pending `releases.mdx` section and rewrites every pin. Add the
   source CI and npm run links to the section, commit, push, wait for CI.
4. Merge the pull request with a **merge commit, never squash**: the tag points at the
   published commit, which must stay on `main` (`release.previous-tag` checks it next
   time). The push to `main` publishes the npm packages ("Publish npm packages").

Verify: `npm view @postdot/cli version` and `npm view @postdot/n8n-nodes-postdot version`
show the new versions, `npm.dist-tags` passes, the GitHub Release carries `compose.yaml`,
`compose.env.example`, `SHA256SUMS` and the Studio archive.

### 13. Post-release smoke check (manual)

1. `docker logout ghcr.io && docker buildx imagetools inspect ghcr.io/postdot/postdot:<version>`.
2. In an empty directory, follow the installation guide as published (release-matched
   `compose.yaml` and `compose.env.example`, `docker compose up -d`) and
   `curl --fail http://127.0.0.1:3000/ready`. Sign in and create a post.
3. `npx @postdot/cli@<cli version> --version` and one authenticated command against it.
4. Upgrade the team's own instance following its infrastructure repository, then check
   `/ready` and the Studio.

### 14. Record and announce (manual, owner)

- Close the Autonomos release task with a worklog: what each step checked, changed and
  deferred, with issue numbers, run links and the digest.
- Announcements are prepared outside this repository; hand over the release record link
  (`https://postdot.app/docs/releases/`) and the GitHub Release. The owner decides what is
  posted and where.
