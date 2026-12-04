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

## 1. Prepare the release PR

- Fetch tags and branch from current `origin/main` as `release/<version>`. Use the next
  alpha version during the alpha. The first release section with a manifest digest on
  main is the previous release. Its Git tag is `v<previous>`.
- Review `git log --first-parent --oneline v<previous>..origin/main`, merged PRs and
  accepted specs. Add a `## <version>` section to `releases.mdx` using the previous
  section as a model. Set its digest to `pending` and use placeholders for the source
  and publication links. Include `### Upgrade from <previous>`, the migration range
  and any breaking changes.
- Check OpenAPI on both versions. Use `/openapi/json` or run
  `bun apps/api/src/openapi-export.ts <file>` on each checkout. Review CLI and MCP
  coverage of new operations and update the producer skills and client references.
- Run `bun run release:version` to consume pending npm changesets. Review and commit the
  package versions, changelogs and lockfile. Name the shipped versions in the notes
  using `\`@postdot/cli\` \`<version>\`` and the equivalent n8n form.
- Walk the surface inventory. Update install, upgrade, backup and transfer guidance
  as needed. For visible Studio changes, run `bun run screenshots` at 1440 and 390 px
  in both themes. Review dependency updates, audit results and distribution notices.
  Record any accepted alpha advisories and reconcile Autonomos.
- Open a draft PR early. Release branches always run upgrade acceptance. When adding
  a response field, assert its expected value for migrated data in
  `production-container-upgrade.py` and preserve strict comparison of existing fields.

## 2. Verify and authorize the exact head

- Keep the branch current with main. Wait for CI, including **Verify** and **Upgrade
  from the previous release**, and review the npm package check when it runs.
- Run `bun run release:preflight --version <version>` from the clean release branch.
  It checks notes, migration sequence and engines, changesets, documentation and
  skill follow-up, pins, metadata, registry versions and CI. `--offline` runs the
  local checks with cached Git refs. Use the online result for publication.
- If `github.brand` fails, the owner updates the organization avatar and repository
  social preview. After confirmation run `bun run release:preflight --confirm-brand`,
  commit, then check CI and rerun preflight on that head.
- Mark the PR ready and give the owner the version, exact SHA, preflight results and known
  risks. A repository admin can authorize the SHA by dispatching the workflow. For a
  delegated dispatch, the admin must submit an approving GitHub review on that SHA.

## 3. Publish and merge

- Dispatch **Publish container release** from `main` with the approved `source_sha`,
  `image_tag`, release notes, previous image digest and visibility acknowledgement.
  The workflow checks approval, CI, branch ancestry and unused tags, then runs
  native AMD64 and ARM64 acceptance. If acceptance fails, fix the PR, rerun CI and
  obtain approval for the new SHA. If publication fails after push, inspect GHCR and
  the GitHub Release before retrying. The workflow rejects an existing version tag.
- Take the digest and run URL from the successful workflow. Run
  `bun run release:pins --version <version> --digest <sha256:digest> --source <sha> --run <url>`.
  Add the source CI link, commit the pins in the same PR and wait for CI. CLI pins
  that refer to npm `latest` still track the currently published package.
- Merge with a **merge commit** so the published image tag's SHA stays on main.
  Monitor **Publish npm packages**. If the run failed or was superseded, use its
  release-mode dispatch from main once there are no pending changesets. Confirm the
  expected versions using `npm view` and add run links to the worklog.

## 4. Verify the published release

- Verify an anonymous GHCR pull and the GitHub Release assets
  (`compose.yaml`, `compose.env.example`, `SHA256SUMS` and the Studio archive).
- Follow the published install guide in an empty directory. Check `/ready`, sign in
  and create a post. Run the new CLI's `--version` and one authenticated command.
- Upgrade the team's instance using its infrastructure repository. Check `/ready`
  and Studio. Record results, deferred work, run links and digest, then hand the
  release links to the owner for announcements.
