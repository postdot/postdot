<!-- cspell:ignore mrhx -->

# Audit triage for the 0.5.0 release

`bun audit` went from 11 vulnerabilities before the mobile app to 34 after
it (26 high, 8 moderate). Every advisory was traced by dependency chain and
sorted by what ships: the server image, the published `@postdot/cli` and
`@postdot/n8n-nodes-postdot` packages (own lockfile in `integrations/`,
`npm audit` clean throughout), or mobile and build tooling only.

## Before and after

| Package | Before | After | Where it resolves | Decision |
| --- | --- | --- | --- | --- |
| postcss | 8.5.34, 8.4.49, 8.5.23 (2 high, 2 moderate) | fixed | Web and docs build tooling, mobile Expo CLI | Root override `^8.5.34` |
| minimatch | 11.0.10, 9.0.9, 10.2.6, 3.1.5 (2 moderate) | fixed | Build tooling (ts-morph, Storybook, glob, Expo) | Root override `^11.0.12` |
| tar | 7.5.24 (21 high, 1 moderate) | fixed | Mobile only, Expo CLI archive extraction | Root override `^8.1.7` |
| image-size | 1.2.1 (2 high) | fixed | Mobile only, Metro asset sizing | Root override `^2.3.0` |
| css-what | 6.2.2 (3 moderate) | accepted | Mobile only, react-native-svg via css-select 5 | See below |
| zod | 3.x copies (1 high) | accepted | Ships in the server image via `@atproto/*` | Already accepted, #78 |

Totals: 34 vulnerabilities (26 high, 8 moderate) down to 4 (1 high,
3 moderate). Bun honors overrides only in the root manifest, so the tar and
image-size overrides sit there; only mobile chains resolve those packages,
so the effect is scoped to mobile in practice.

## Why the overrides are safe to take

- postcss `^8.5.34` is the current 8.5.x line. The vulnerable copies were
  8.5.23 and 8.4.49 in build chains. PostCSS never runs in the server
  process; it processes CSS at build time.
- minimatch `^11.0.12` matches what glob 14 (already overridden at the root)
  resolves today. The remaining chains are build and dev tooling.
- tar `^8.1.7`: Expo CLI calls `extract()` from its tar utility, with native
  archive tools first and the JS module as fallback. Tar 8 still exports
  `extract` and `x`. Smoke-tested from the installed copy.
- image-size `^2.3.0`: Metro calls the default export. Image-size 2 still
  exports `imageSize as default`. Smoke-tested against a PNG buffer.

Mobile tests (55) and typecheck pass on the new tree. `bun run notices`
prints the same 647 of 670 production packages and the same hash as
committed, so the shipped notice files do not change: none of the
overridden packages is in the production closure.

## Accepted advisories

- css-what (GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942, GHSA-9j36-46c5-8qff,
  moderate): resolves only through `react-native-svg` and css-select 5 in
  the mobile workspace. The fix (css-what 8) lands with a newer css-select
  in an Expo SDK update; forcing css-what 8 under css-select 5 pairs a new
  selector AST with an older matcher. It is not in the server image or the
  published packages. Revisit when Expo updates css-select.
- zod (GHSA-mrhx-c7xc-m3w5, high): unchanged from 0.4.0. The Bluesky client
  still ships Zod 3, the `@atproto/*` bump stays deferred in
  `.github/deferred-dependencies.json`, and the release notes keep it under
  Known issue (#78).

Dependabot has no open alerts. `npm audit` in `integrations/` reports
0 vulnerabilities, so the published CLI and n8n packages carry none of the
advisories above.
