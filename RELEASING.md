# Releasing Postdot

A release is a container image, its GitHub Release, the `@postdot/cli` and
`@postdot/n8n-nodes-postdot` packages, and every page, skill and pin that describes them.
Agents follow the [postdot-release skill](.agents/skills/postdot-release/SKILL.md): one
ordered checklist from "main is ready" to "installed and announced", with how to verify
each step and which steps need the owner.

## When to release

Release a batch, not a fix. A release is cut when `main` holds enough to be worth testing
on a real instance, and an instance gets time to be tested before the next one replaces
it. A security fix is the exception.

## One pull request

Everything for a release lands in one pull request from `release/<version>`:

1. Scope, release notes (`releases.mdx`, digest `pending`), documentation, skills and
   package versions (`bun run release:version` consumes the changesets).
2. CI runs the full suites and upgrade acceptance against the previous release.
   `bun run release:preflight --version <version>` checks the rest mechanically.
3. A repository admin authorizes the head SHA. "Publish container release" publishes that head.
4. `bun run release:pins` fills in the digest and points every pin at the new release,
   in the same pull request.
5. Merge with a merge commit (never squash, the tag must stay on `main`). The push to
   `main` publishes the npm packages.

Changesets never opens a pull request: the npm workflow holds pending changesets until a
release pull request versions them.

## What blocks a release

- A failing `release:preflight` check, CI job or upgrade acceptance.
- From the first release candidate, a known exploitable advisory. During the alpha an
  advisory can be accepted when the release worklog documents it.
- No owner approval of the exact SHA to publish.
