# Releasing Postdot

A release is a container image, its GitHub Release, and every page, skill and package that
describes it. The image is the easy part; the rest drifts silently, because no linter knows
that a sentence became false. This checklist is how we catch it.

## When to release

Release a batch, not a fix. Work accumulates on one milestone branch; a release is cut when
it holds enough to be worth testing on a real instance, and an instance gets time to be
tested before the next one replaces it. A security fix is the exception.

## 1. Before publishing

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

| Surface | What goes stale |
| --- | --- |
| `apps/docs/content/docs/(self-hosting)/(deployment)/` (installation, Docker Swarm, Kubernetes, reverse proxy) | Image tag and digest, required variables (bootstrap token), supported databases and storage, "upgrade from" version |
| `compose.env.example`, `skills/postdot-self-host/assets/compose.env.example`, `apps/api/.env.example` | Image pin, new required or commonly needed variables |
| `skills/` (all `SKILL.md` metadata, `references/`, `scripts/prepare.py`, `scripts/request.py`) | Version, digest, endpoints, what API keys can do, what the CLI and MCP cover |
| `README.md` and its Studio screenshot, `apps/docs/public/product/*` | Screenshots of a Studio that changed; feature and provider lists |
| Docs homepage (`apps/docs/src/components/public-*.tsx`) and FAQ, feature pages (`apps/docs/content/features/`), comparisons (`apps/docs/content/alternatives/`) | Provider list, feature claims, what Postdot offers next to other tools |
| Release notes draft (`.autonomos/reviews/alpha-10-release-notes-draft.md` or the next one) | Every change merged into the milestone branch, kept as it lands |
| `apps/docs/content/docs/(developers)/(clients)/` (CLI reference, MCP, n8n) and `integrations/cli/README.md`, `integrations/n8n/README.md` | Commands, versions, tested n8n version, install tag |
| Guides under `apps/docs/content/docs/(guides)/` | Renamed labels and moved controls |
| `.github/workflows/container-release.yml`, `container-candidate.yml`, `scripts/production-container-upgrade.py` | `previous_image` must be the release being upgraded from |
| `scripts/qualify-public-cli.ts`, `.github/workflows/n8n.yml` | Published CLI version and image digest they qualify against |

Retake the product screenshots when the composer, calendar, queue or navigation changed
visibly since they were taken.

### npm packages

- `@postdot/cli` and `@postdot/n8n-nodes-postdot` are released by Changesets on their own
  cadence. Before a container release, check that a change to the API, CLI or MCP surface
  has a changeset, and that the package README matches what it ships.
- Keep the `alpha` dist-tag equal to `latest`, or remove it, so `@alpha` never installs an
  older package (`npm view @postdot/cli dist-tags`).

## 2. Publishing

1. The release commit is on `main` and its push CI run passed.
2. Run "Publish container release" from `main` with the version, the full source SHA,
   one paragraph of user-facing notes, and the previous release's manifest digest. It builds
   on native AMD64 and ARM64, upgrades a data set created with the previous image, restores
   it with the previous executable, and only then publishes.
3. If acceptance fails, fix the cause on `main` and rerun with the new SHA; nothing was
   published.
4. Confirm anonymous access: `docker buildx imagetools inspect ghcr.io/postdot/postdot:<version>`
   after `docker logout ghcr.io`, and check that the GitHub Release carries `compose.yaml`,
   `compose.env.example`, `SHA256SUMS` and the Studio archive.

## 3. After publishing

In one change on `main`:

- Add the release to `apps/docs/content/docs/(self-hosting)/(deployment)/releases.mdx`
  (digest, source, runs, changes, upgrade notes).
- Point every pin from the table above at the new tag and digest, including the
  `previous_image` defaults for the next release.
- `bun test scripts/release-pins.test.ts` must pass.
- Record the release in `.autonomos` (task and worklog).
