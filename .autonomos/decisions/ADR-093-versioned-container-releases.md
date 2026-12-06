# ADR-093 — Versioned container releases

- Status: accepted
- Provenance: release policy accepted on 2026-10-11; first publication authorized
  and completed on 2026-10-24. Consolidated under DOCS-581 without a new policy decision.
- Supersedes: the location of the former root docs release-policy.md, not its accepted scope.

## Decision

Distribute the first alpha through `ghcr.io/postdot/postdot`, tag
`0.1.0-alpha.1`, for native-accepted Linux AMD64 and ARM64. Publish manually from
an exact recorded source with successful integration CI and container recovery
acceptance on both advertised architectures. Do not publish automatically on main
pushes, silently reduce platforms or reassign an existing version tag. Do not use a latest
alias during the alpha period.

Amendment (2026-12-05, owner): the release after `0.1.0-alpha.16` is `0.2.0`, without a
prerelease suffix. Releases stay on 0.x: a minor bump marks a breaking change and comes
with migration notes, a patch bump is compatible. The public stability page states the
promise; there is still no `latest` alias.

Amendment (2026-12-05, owner): the owner's request to release is the authorization. The
agent publishes the exact head once CI and the release preflight are green on it, with no
separate per-SHA approval; the workflow still requires a repository admin's dispatch or an
admin's approving review on that SHA.

Amendment (2026-12-06, owner): every push to `main` builds and pushes
`ghcr.io/postdot/postdot:edge` together with an immutable `edge-<short-sha>` tag for Linux
AMD64 and ARM64 through `.github/workflows/container-edge.yml`, reusing the shared
`.github/actions/publish-container-image` action without the full release upgrade acceptance
suite. `edge` is an explicit opt-in moving tag for testers who want to try unreleased work on
a test installation; it is not a production channel and carries no upgrade or rollback
guarantee. Versioned releases remain manual and immutable, and there is still no `latest`
alias so ordinary installations never pull an unreviewed build by accident.

Publication requires explicit authorization. Public source and a successful
candidate build alone do not authorize an image push or public package visibility.
Verify actual package visibility and anonymous access independently of repository
visibility. Record version, exact source, manifest digest, platforms and release notes.

Preserve available upstream notices and matching decoder source/build information.
This is bounded distribution work, not authorization for exhaustive dependency
license investigations or invented attribution.

## Upgrade evidence

The first public image has no previous release to upgrade from. Do not label a
same-version restart as an upgrade test. For subsequent releases, validate an
isolated previous-release data set upgraded to the candidate, representative
project/media preservation, and restoration of its pre-upgrade backup with the
matching prior executable. Send no provider requests in this acceptance fixture.
Image rollback alone does not reverse migrations or external publication effects.

## Current implementation and evidence

`container-release.yml` validates source/tag authorization, invokes native candidate
acceptance, builds the multi-platform image and checks its manifest. It records
visibility; it does not automatically change a private package to public.
Since 2026-12-04 the exact source may be a commit of `main` with a successful push CI run
or the CI-tested head of the open `release/<version>` pull request that contains `main`;
that pull request merges with a merge commit so the release tag stays on `main`
(`.agents/skills/postdot-release/SKILL.md`).

The first publication is recorded in RELEASE-579 and the public release page.
The original policy and its historical candidate examples remain in the
[root-documentation snapshot](../archive/root-documentation-2026-10-25/source/docs/deployment/release-policy.md).
Future workflow changes must preserve the accepted requirements above; the
historical document is not a command to rerun old release attempts.
