# Surfaces that describe the product

Check each one against the app on the release commit. The most sensitive come first: a
wrong statement there breaks an installation or misleads about access. Pins in these files
are checked by `bun run release:preflight` (`pins.current`, `pins.packages`) and rewritten by
`bun run release:pins`; everything else is read by an agent.

| Surface | What goes stale |
| ------- | --------------- |
| `apps/docs/content/docs/(self-hosting)/(deployment)/` (installation, upgrades, backups, Docker Swarm, Kubernetes, reverse proxy) | Image tag, digest and source commit, required variables, supported databases and storage, "upgrade from" version |
| `apps/docs/content/docs/(self-hosting)/(deployment)/releases.mdx` | The release section: changes, upgrade notes, migration range, package versions, links |
| `compose.env.example`, `skills/postdot-self-host/assets/compose.env.example`, `apps/api/.env.example` | Image pin, new required or commonly needed variables |
| `skills/` (all `SKILL.md` metadata, `references/`, `scripts/prepare.py`, `scripts/request.py`) | Version, digest, endpoints, what API keys can do, what the CLI and MCP cover |
| `README.md` and its Studio screenshot, `apps/docs/public/product/*` | Screenshots of a Studio that changed; feature and provider lists; install snippet |
| Docs homepage (`apps/docs/src/components/public-*.tsx`) and FAQ, feature pages (`apps/docs/content/features/`), comparisons (`apps/docs/content/alternatives/`) | Provider list, feature claims, what Postdot offers next to other tools |
| `apps/docs/content/docs/reference/` (generated from OpenAPI at build) | Operations, parameters and descriptions; build the docs to see them |
| `apps/docs/content/docs/(developers)/(clients)/` (CLI reference, MCP, n8n) and `integrations/cli/README.md`, `integrations/n8n/README.md` | Commands, versions, tested n8n version, install tag |
| Guides under `apps/docs/content/docs/(guides)/` | Renamed labels and moved controls |
| `.github/workflows/container-release.yml`, `container-candidate.yml`, `scripts/production-container-upgrade.py` | `previous_image` must be the release being upgraded from |
| `scripts/qualify-public-cli.ts`, `.github/workflows/n8n.yml` | Published CLI version and image digest they qualify against |
| `.github/release-metadata.json`, GitHub repository and organization profile | Description, homepage, topics, website, avatar and social preview after a brand change |
