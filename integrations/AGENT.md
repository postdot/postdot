# Public integrations

- This private npm workspace owns public npm packages and their release tooling. Keep it outside the root Bun workspaces and the Postdot server dependency graph. Use Node.js 24 and run npm commands from `integrations/`; the shared `package-lock.json` belongs here.
- Public package READMEs address installation and use by integration users. Keep repository architecture, build instructions, lint exceptions, release credentials and maintainer procedures in this file or the package's `AGENT.md`.
- Changesets formatting is disabled in its own config so generated changelogs do not load the ancestor Bun repository formatter or its unavailable dependencies in release CI. Package code checks still use the official n8n toolchain.
- In detached CI checkouts, Changesets status needs full Git history and an explicit remote base (`npm run changeset -- status --since origin/main`); the local `main` branch need not exist.
- Add a changeset with `npm run changeset` for package changes. `integrations/.changeset` owns versioning independently of Postdot application releases. Keep prerelease mode on `alpha` until the owner approves a stable release.
- Versioning happens in the release pull request (`bun run release:version` at the repository root), never in a bot pull request. `.github/workflows/npm-publish.yml` holds publication while changesets are pending and publishes the versions missing from npm once a release pull request has consumed them. The workflow builds and checks n8n and the CLI before packing and publishing reviewed archives. Do not publish from a developer machine. Routine releases use OIDC only.
- npm must trust owner `postdot`, repository `postdot`, workflow `npm-publish.yml`, with no environment. Configure this once in the package's npm Settings / Trusted Publisher section using interactive npm account authentication. GitHub grants `id-token: write`; npm exchanges that identity for publishing authorization and records provenance. Do not claim OIDC publication has passed until an actual CI release succeeds.
- Changesets creates package-qualified release tags. Keep npm-package GitHub release creation disabled so these releases do not replace the application's latest GitHub release.

## Development and release checks

```sh
cd integrations
npm ci --ignore-scripts
npm run typecheck
npm run lint
npm run build
npm run changeset -- status
npm pack --workspace @postdot/n8n-nodes-postdot --dry-run
```

`npm run version-packages` applies pending changesets, updates the changelog and synchronizes the npm lockfile. Inspect the version diff before merging the release pull request. `npm run release` is CI-only and checks the repository, main branch, workflow identity and OIDC environment before calling Changesets.

See [cli/AGENT.md](cli/AGENT.md) for CLI packaging, initial publication, released-image qualification, and shell completion acceptance, and [n8n/AGENT.md](n8n/AGENT.md) for n8n node constraints.
