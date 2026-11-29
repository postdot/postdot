# Releasing Postdot

A release is a container image, its GitHub Release, and every page, skill and package that
describes it. The image is the easy part; the rest drifts silently, because no linter knows
that a sentence became false. This checklist is how we catch it.

## When to release

Release a batch, not a fix. Work accumulates on one milestone branch; a release is cut when
it holds enough to be worth testing on a real instance, and an instance gets time to be
tested before the next one replaces it. A security fix is the exception.

## 1. Readiness review, run by an agent

Some checks cannot be scripted well: whether a screenshot still shows today's Studio, whether
the CLI still covers what the API can do, whether a sentence in `AGENT.md` was overturned
three weeks ago. An agent walks this review the way a person would, on the milestone branch,
after its last feature is merged and before the release pull request leaves draft. Everything it changes
ships in the same release; nothing is fixed afterwards. Each step ends with commits, or with
an issue that names what was deferred and why.

1. **Scope.** List what changed since the previous release: `git log --first-parent
<previous source SHA>..HEAD`, the tasks closed since then, and the specs and decision
   records added or amended. Every later step works from this list. Check each open GitHub
   issue against it: close the ones the release fixes with a comment naming the commits, and
   close reports that could not be reproduced instead of waiting for an answer to our own
   issue.
2. **API, CLI and MCP move together.** Compare the OpenAPI document of the previous image with
   the candidate (`/openapi/json` on both, or the route files). For each operation added or
   changed that a person or an agent would use, the CLI has a command and MCP has a tool, both
   documented in the client references. Close the gaps in this release, or file an issue with
   the reason. Every API, CLI or MCP change has a changeset for `@postdot/cli` and, when it
   touches the node, `@postdot/n8n-nodes-postdot`.
3. **Screenshots.** Retake the README image and `apps/docs/public/product/*` with
   `bun run screenshots` (a seeded disposable installation of the candidate, see
   `scripts/product-screenshots.ts`) whenever navigation, the composer, the calendar, the queue
   or settings changed visibly, at 1440 and 390 px in both themes. Compare every picture in
   the guides with the candidate; replace or remove the ones that show an older Studio.
4. **Stale information.** Walk the surface table in section 2. Search the repository for the
   previous version string, removed features and renamed labels. Read `AGENT.md`,
   `DESIGN.md`, `README.md` and the skills against the decisions of this milestone: a
   statement that a later decision overturned is updated, or its decision record is
   superseded.
5. **Autonomos upkeep.** Run the Autonomos `reconcile` workflow: archive closed tasks and
   worklogs that are now history, bring `ISSUES.md`, `TASKS.md` and worklogs back within
   their size budgets, mark specs and decisions with their real status, and close or move
   tasks that the release made obsolete.
6. **Let CI run the long checks.** Push the integration branch and open the release pull
   request as a draft as soon as the scope is settled, so CI runs what is slow on one machine
   while the other steps go on: the whole browser suite in production mode (five shards, about
   eight minutes, including the anonymous sign-in budget), the editor lab, password reset,
   the PostgreSQL suites and production image backup and restore. Locally, run only the specs
   and packages a step touched; `bun run test:e2e:parallel` remains for a full local run when
   CI is unavailable. Splitting shards onto a second, smaller machine was measured slower than
   four local shards, so it is not part of the procedure.
7. **Record.** The release worklog lists what each step checked, what it changed and what it
   deferred, with issue numbers.

## 2. Before publishing

### Dependencies

- Upgrade dependencies across the workspace and `integrations/` (`bun outdated`,
  `npm outdated` in `integrations/`), then resolve every open Dependabot alert
  (`gh api repos/postdot/postdot/dependabot/alerts --jq '.[] | select(.state=="open")'`).
- Run `bun audit` and `npm audit` in `integrations/`. During the alpha a remaining advisory
  can be accepted when it is documented in the release record; from the first release
  candidate, a known exploitable advisory blocks the release.
- Regenerate `THIRD_PARTY_NOTICES.md` and `licenses/` when a production dependency, a font
  or a vendored component changed.

### Surfaces that describe the product

Check each one against the app as it is on the release commit. The most sensitive come
first: a wrong statement there breaks an installation or misleads about access.

| Surface                                                                                                                                                         | What goes stale                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `apps/docs/content/docs/(self-hosting)/(deployment)/` (installation, Docker Swarm, Kubernetes, reverse proxy)                                                   | Image tag and digest, required variables (bootstrap token), supported databases and storage, "upgrade from" version |
| `compose.env.example`, `skills/postdot-self-host/assets/compose.env.example`, `apps/api/.env.example`                                                           | Image pin, new required or commonly needed variables                                                                |
| `skills/` (all `SKILL.md` metadata, `references/`, `scripts/prepare.py`, `scripts/request.py`)                                                                  | Version, digest, endpoints, what API keys can do, what the CLI and MCP cover                                        |
| `README.md` and its Studio screenshot, `apps/docs/public/product/*`                                                                                             | Screenshots of a Studio that changed; feature and provider lists                                                    |
| Docs homepage (`apps/docs/src/components/public-*.tsx`) and FAQ, feature pages (`apps/docs/content/features/`), comparisons (`apps/docs/content/alternatives/`) | Provider list, feature claims, what Postdot offers next to other tools                                              |
| Release notes draft (`.autonomos/reviews/alpha-10-release-notes-draft.md` or the next one)                                                                      | Every change merged into the milestone branch, kept as it lands                                                     |
| `apps/docs/content/docs/(developers)/(clients)/` (CLI reference, MCP, n8n) and `integrations/cli/README.md`, `integrations/n8n/README.md`                       | Commands, versions, tested n8n version, install tag                                                                 |
| Guides under `apps/docs/content/docs/(guides)/`                                                                                                                 | Renamed labels and moved controls                                                                                   |
| `.github/workflows/container-release.yml`, `container-candidate.yml`, `scripts/production-container-upgrade.py`                                                 | `previous_image` must be the release being upgraded from                                                            |
| `scripts/qualify-public-cli.ts`, `.github/workflows/n8n.yml`                                                                                                    | Published CLI version and image digest they qualify against                                                         |

Retake the product screenshots with `bun run screenshots` when the composer, calendar, queue
or navigation changed visibly since they were taken.

### npm packages

- `@postdot/cli` and `@postdot/n8n-nodes-postdot` are released by Changesets in the same
  window as the container: the CLI must speak the API of the image it ships with. Check that
  every API, CLI or MCP change has a changeset and that the package README matches what it
  ships. A package fix between container releases may still ship on its own.
- Keep the `alpha` dist-tag equal to `latest`, or remove it, so `@alpha` never installs an
  older package (`npm view @postdot/cli dist-tags`).

## 3. Publishing

1. The release commit is on `main` and its push CI run passed.
2. Run "Publish container release" from `main` with the version, the full source SHA,
   one paragraph of user-facing notes, and the previous release's manifest digest. It builds
   on native AMD64 and ARM64, upgrades a data set created with the previous image, restores
   it with the previous executable, and only then publishes.
3. If acceptance fails, fix the cause on `main` and rerun with the new SHA; nothing was
   published.
4. Merge the Changesets "version packages" pull request that the npm workflow opened, so the
   CLI and the n8n node publish with the image; check `npm view @postdot/cli version`.
5. Confirm anonymous access: `docker buildx imagetools inspect ghcr.io/postdot/postdot:<version>`
   after `docker logout ghcr.io`, and check that the GitHub Release carries `compose.yaml`,
   `compose.env.example`, `SHA256SUMS` and the Studio archive.

## 4. After publishing

In one change on `main`:

- Add the release to `apps/docs/content/docs/(self-hosting)/(deployment)/releases.mdx`
  (digest, source, runs, changes, upgrade notes).
- Point every pin from the surface table in section 2 at the new tag and digest, including the
  `previous_image` defaults for the next release.
- `bun test scripts/release-pins.test.ts` must pass.
- Record the release in `.autonomos` (task and worklog).
