# Releasing Postdot

A release is a container image, its GitHub Release, the `@postdot/cli` and
`@postdot/n8n-nodes-postdot` packages, and every page, skill and pin that describes them.
Agents follow the [postdot-release skill](.agents/skills/postdot-release/SKILL.md): one
ordered checklist from "main is ready" to "installed and announced", with how to verify
each step and which steps need the owner.

## When to release

Release a batch, not a fix. A release is cut when `main` holds enough to be worth testing
on a real installation, and an installation gets time to be tested before the next one replaces
it. A security fix is the exception.

## One pull request

Everything for a release lands in one pull request from `release/<version>`:

1. Refresh the baseline first, in its own pull request: Bun, the `Dockerfile` base
   images and vendored sources, the locked dependencies, the workflow actions and the
   open advisories, all at their latest compatible version. Record what you do not take
   in `.github/deferred-dependencies.json` with a reason, and check the hybrid TLS group
   from the candidate image against a controlled verifier ([#167]).
2. Scope, release notes (`releases.mdx`, release date and digest `pending`), documentation,
   skills and package versions (`bun run release:version` consumes the changesets).
3. CI runs the full suites and upgrade acceptance against the previous release.
   `bun run release:preflight --version <version>` checks the rest mechanically,
   including that Bun is the latest stable and that nothing is outdated beyond the
   recorded deferrals.
4. The owner's request to release authorizes it. Once CI is green on the exact head, the
   agent dispatches "Publish container release" with a repository admin's credentials, and
   the workflow publishes that head.
5. `bun run release:pins` fills in the digest and points every pin at the new release,
   in the same pull request. While the new `@postdot/cli` version is still unpublished on
   npm, released CLI qualification packs and tests the local tarball of that matching
   manifest version against the published container image so the `npm packages` check
   stays green.
6. Merge with a merge commit (never squash, the tag must stay on `main`). The push to
   `main` publishes the npm packages, after which released CLI qualification installs from
   npm.

[#167]: https://github.com/postdot/postdot/issues/167

Changesets never opens a pull request: the npm workflow holds pending changesets until a
release pull request versions them.

## What blocks a release

- A failing `release:preflight` check, CI job or upgrade acceptance.
- From 1.0, a known exploitable advisory. Before 1.0 an advisory can be accepted when the
  owner agrees, the release worklog and the deferred-work issue document it, and the release
  notes name it under **Known issue**.
- No owner request for the release, or CI not green on the exact head to publish.
