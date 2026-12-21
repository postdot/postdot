---
name: postdot-release
description: Prepare, verify and publish a Postdot container and npm release in one pull request.
metadata:
    short-description: Run a Postdot release end to end
---

# Postdot release

Read [RELEASING.md](../../../RELEASING.md) for release policy and
[surfaces.md](references/surfaces.md) for the documentation and distribution inventory.
Track the release in Autonomos.

## 1. Refresh the dependency baseline

Do this first, on `main`, in its own pull request, so the release pull request starts
from a current runtime and lockfile. [#167](https://github.com/postdot/postdot/issues/167)
and [#78](https://github.com/postdot/postdot/issues/78) track the recurring part.

- Bun: read the latest stable with `npm view bun@latest version`. Update the root
  `package.json` `packageManager` and `engines`, every workspace `engines.bun`, the
  `oven/bun` tags in `Dockerfile`, and the version that
  `apps/docs/content/docs/(developers)/(architecture)/contributing.mdx` names. The
  `runtime.bun` preflight check fails when one of those pins differs.
- Base images, actions and vendored sources: check the `Dockerfile` base images and its
  FFmpeg source against their latest stable release, and every `uses:` in
  `.github/workflows` against `gh api repos/<owner>/<repo>/releases/latest`. Update the
  tags, digests and source checksum, then build the changed stage to prove it
  (`docker build --target poster .` for FFmpeg).
- Locked dependencies: run `bun outdated -r` from the root and `npm outdated` in
  `integrations/`. Update patches and minors. Take a major only when its migration is
  small and safe; otherwise add an entry to `.github/deferred-dependencies.json` with
  both versions, the reason and the tracking issue. Review the deferral again if either
  version changes. A deferral for a major leaves compatible updates required. The `deps.deferrals`,
  `deps.outdated` and `deps.deferrals-stale` preflight checks read that file.
- Advisories: review `gh api repos/postdot/postdot/dependabot/alerts`, then run
  `bun audit` and `npm audit` in `integrations/`. Never run `bun audit fix`: it can
  downgrade transitive packages. Record every advisory you accept in the release
  worklog and in #78.
- Hybrid TLS (#167): start a controlled verifier, not a public endpoint that CI must
  reach, for example an OpenSSL 3.5 or newer `s_server` on a certificate you generated
  locally, and reach it from the candidate image. Read the negotiated group back and
  require `X25519MLKEM768`; repeat with a classical-only group list to prove the
  fallback still connects. Record the group, the verifier, the image digest and the
  fallback result in the worklog.
- Prove it: `bun install`, `bun run check:quick`, the unit suites, the production web
  build and the docs build. Let CI run the browser matrix, upgrade acceptance and
  container recovery, which the lockfile change triggers.

## 2. Prepare the release PR

- Fetch tags and branch from current `origin/main` as `release/<version>`. Pick the
  version the [stability page](<../../../apps/docs/content/docs/(self-hosting)/(deployment)/stability.mdx>)
  promises: a minor bump (`0.3.0`) when the release breaks an API, CLI or MCP contract,
  stored settings or a deployment step, a patch bump (`0.2.1`) for compatible changes.
  No prerelease suffix: the release after `0.1.0-alpha.16` is `0.2.0`. For that first
  stable 0.x release, run `npx changeset pre exit` in `integrations/` before
  `release:version` so the npm packages leave the alpha prerelease mode too. The first
  release section with a manifest digest on main is the previous release. Its Git tag
  is `v<previous>`.
- Review `git log --first-parent --oneline v<previous>..origin/main`, merged PRs and
  accepted specs. The tag is the source SHA, so the previous release's pins PR shows
  up in this range. Add a `## <version>` section to `releases.mdx` using the previous
  section as a model. Set `- Released: pending` as the first bullet and
  `Manifest digest: \`pending\``, link the source as `tree/pending`and the publication
  run as`(pending)`; `release:pins`fills all four.
  Include`### Upgrade from <previous>`, the migration range and any breaking or
  behavior changes for API, MCP and CLI clients and for stored settings.
- Check each open GitHub issue against the scope: close the ones the release fixes with a
  comment naming the commits, and update the deferred-work issues.
- Check OpenAPI on both versions: `git worktree add --detach <scratch>/prev v<previous>`,
  symlink this checkout's `node_modules` into it, and run
  `bun apps/api/src/openapi-export.ts <file>` in each. Diff the operation IDs and look for
  removed or newly required fields. Each new operation needs an MCP tool
  (`apps/api/src/modules/mcp/tool-catalog.ts`, provider tools in
  `apps/api/src/providers/operation-registry.ts`) and a CLI command (`packages/cli/src`).
  Close gaps with a changeset before versioning, and update the producer skills and
  client references. Remove the worktree afterwards.
- Run `bun run release:version` once, after the last changeset, to consume pending npm
  changesets. Review and commit the package versions, changelogs and lockfile. Name the
  shipped versions in the notes using `\`@postdot/cli\` \`<version>\`` and the equivalent
  n8n form.
- Dependencies: repeat the `bun outdated -r` and `npm outdated` review from step 1 and
  confirm every remaining entry is recorded in `.github/deferred-dependencies.json`.
  Fix open Dependabot alerts (`gh api repos/postdot/postdot/dependabot/alerts`), then
  run `bun audit` and `npm audit` in `integrations/`. Do not run `bun audit fix`: it can
  downgrade transitive packages. Record each accepted advisory in the release
  worklog and the deferred-work issue. When a production dependency changed, run
  `bun run notices` and update the counts and hash it prints in
  `THIRD_PARTY_NOTICES.md` and `licenses/README.md`.
- Walk the surface inventory. Update install, upgrade, backup and transfer guidance
  as needed. For visible Studio changes, run `bun run screenshots` at 1440 and 390 px
  in both themes. It rewrites every picture, so compare them with the committed ones
  (`magick compare -metric AE -fuzz 2%`) and keep only the views that really changed.
- Reconcile Autonomos: `autonomos close` the tasks the release finished, move their
  worklogs and assets to `.autonomos/archive/<version>/` (`alpha-<n>` for the alphas) with
  a README and fix relative links, open a `RELEASE-<n>` task with its worklog, and check `autonomos status` budgets.
- Open a draft PR early. Release branches always run upgrade acceptance. When adding
  a response field, assert its expected value for migrated data in
  `production-container-upgrade.py` and preserve strict comparison of existing fields.

## 3. Verify the exact head

- Keep the branch current with main. Wait for CI, including **Verify** and **Upgrade
  from the previous release**, and review the npm package check when it runs.
- Run `bun run release:preflight --version <version>` from the clean release branch.
  It checks notes, migration sequence and engines, changesets, documentation and
  skill follow-up, pins, Bun pins, recorded deferrals, dependency freshness, metadata,
  registry versions and CI. `--offline` runs the local checks with cached Git refs and
  skips the freshness checks, which need npm. Use the online result for publication.
- If `github.brand` fails, the owner updates the organization avatar and repository
  social preview. After confirmation run `bun run release:preflight --confirm-brand`,
  commit, then check CI and rerun preflight on that head. The owner may instead accept
  it as a known failure for this release; record that in the release worklog.
- The owner's request to release is the approval: there is no separate per-SHA
  approval step. Once CI and the online preflight are green on the exact head, mark the
  PR ready (the publish workflow refuses a draft) and publish that head. Ask the owner
  only for a decision the checks cannot make, such as an advisory to accept or a
  `github.brand` failure, and record their answer in the release worklog.
- The workflow's gate stays: it publishes only when dispatched by a repository admin,
  or for a delegated dispatch when a repository admin submitted an approving GitHub
  review on that SHA.

## 4. Publish and merge

- Dispatch **Publish container release** from `main` with the verified head as `source_sha`,
  `image_tag`, release notes, previous image digest and visibility acknowledgement.
  The workflow checks approval, CI, branch ancestry and unused tags, then runs
  native AMD64 and ARM64 acceptance. If acceptance fails, fix the PR, wait for CI on the
  new head and publish that one. If publication fails after push, inspect GHCR and
  the GitHub Release before retrying. The workflow rejects an existing version tag.
- Take the digest and run URL from the successful workflow. Run
  `bun run release:pins --version <version> --digest <sha256:digest> --source <sha> --run <url>`.
  Add `- [Source integration CI](<run URL>).` after the publication link, using the
  successful `pull_request` CI run on the published SHA. The npm publication run only
  exists after the merge, so it goes in the worklog, not in the release section.
  Commit the pins in the same PR and wait for CI. The CLI reference, the n8n guide and the
  CLI qualification name the versions in `integrations/`, which publish when the PR merges.
  While that new `@postdot/cli` manifest version is not on npm yet,
  `qualify-public-cli.ts --released` packs and qualifies the local tarball of the same
  version against the published container image, so the `npm packages` check passes on the
  pins commit and during the merge push without a rerun. Once npm serves the version,
  `--released` installs from npm.
- Merge with a **merge commit** so the published image tag's SHA stays on main.
  Monitor **Publish npm packages**. If the run failed or was superseded, use its
  release-mode dispatch from main once there are no pending changesets. Confirm the
  expected versions using `npm view` and add run links to the worklog.

## 5. Verify the published release

- Verify an anonymous GHCR pull and the GitHub Release assets
  (`compose.yaml`, `compose.env.example`, `SHA256SUMS` and the Studio archive).
- Follow the published install guide in an empty directory. Check `/ready`, sign in
  and create a post. The npm tarball can lag behind `npm view`. If the smoke install
  returns a registry 404 after the version appears, retry the same pinned install
  with backoff before diagnosing a packaging failure. Run the new CLI's `--version`
  and one authenticated command.
- Upgrade the team's instance using its infrastructure repository. Check `/ready`
  and Studio. Record results, deferred work, run links and digest, then hand the
  release links to the owner for announcements.

## 6. Hotfix a released version

Use this for a critical fix to an already released version while `main` has moved
ahead with features and migrations that must not ship unvalidated. A hotfix is a
surgical patch anchored on the released tag, never a pull request that reverts
`main`.

- Branch `hotfix/<patch>` from the released tag `v<base>` (for example
  `hotfix/0.9.1` from `v0.9.0`) and cherry-pick only the fix commits. Keep the
  version bump to the patch the branch names; do not run `release:version`.
- Push the branch. CI runs the full suite on `hotfix/*` pushes, including
  **Upgrade from the previous release** against the previous release pinned on
  `main` (the tagged tree still pins its own predecessor).
- A repository admin dispatches **Publish container release** from `main` with
  `image_tag` `<patch>`, `source_sha` the hotfix head, and `previous_image` the
  base release's image: `PREVIOUS` on `origin/main`, digest-only or in the tagged
  `ghcr.io/postdot/postdot:<base>@sha256:...` form. The workflow verifies that
  `v<base>` was released from `main` and is an ancestor of the hotfix head, that
  the previous image matches the pin on `main` or on the hotfix head, that the
  branch head stayed fixed during acceptance, and that **Verify** and
  **Upgrade from the previous release** passed on the exact head. It creates
  `v<patch>` at the hotfix head and the GitHub Release; no pull request is
  involved, so only an admin dispatch can authorize it.
- Land the same fix on `main` separately (its own pull request, or a cherry-pick
  when the fix was authored there) so the next release keeps it. Never merge the
  hotfix branch to `main`.
- Record the digest, run URL and source in the release notes for `v<patch>`, then
  verify the published image and upgrade the team's instance as in step 5.
