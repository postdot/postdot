import { expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
    completeReleaseSection,
    findBunPinMismatches,
    findPackagePinMismatches,
    findPinMismatches,
    formatReleaseDate,
    latestPublishedRelease,
    PACKAGE_MANIFESTS,
    parseReleaseSections,
    readPackageVersions,
    RELEASES_FILE,
    replacePin,
    resolveRuleFiles,
} from './release/pins'

const ROOT = resolve(import.meta.dir, '..')

function read(file: string): string | undefined {
    const path = resolve(ROOT, file)
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined
}

test('every Bun pin in the tree matches the packageManager pin', () => {
    const list = (file: string) => resolveRuleFiles(file, ROOT)
    expect(findBunPinMismatches(read, list).mismatches).toEqual([])
})

test('every current release pin matches the latest release in releases.mdx', () => {
    const latest = latestPublishedRelease(read(RELEASES_FILE) ?? '')
    expect(findPinMismatches(latest, read, file => resolveRuleFiles(file, ROOT))).toEqual([])
})

test('every package pin names the version its manifest publishes', () => {
    const list = (file: string) => resolveRuleFiles(file, ROOT)
    const mismatches = findPackagePinMismatches(readPackageVersions(read), read, list)
    if (mismatches.length === 0) return
    // A release pull request versions the packages before they publish; until its pins
    // commit, the guides keep naming the versions the previous release shipped. A package
    // this release does not re-version keeps its published version, so the changelog's
    // second entry is not the fallback. The previous release section names both.
    const section = parseReleaseSections(read(RELEASES_FILE) ?? '').find(
        candidate => candidate.digest !== null
    )
    const published = Object.fromEntries(
        PACKAGE_MANIFESTS.map(({ name }) => [
            name,
            new RegExp(`\`${name}\`\\s+\`([^\`]+)\``).exec(section?.body ?? '')?.[1] ?? '',
        ])
    )
    expect(findPackagePinMismatches(published, read, list)).toEqual([])
})

test('a guide that names another package version is a mismatch', () => {
    const files: Record<string, string> = {
        'integrations/cli/package.json': '{ "version": "0.2.0" }',
        'integrations/n8n/package.json': '{ "version": "0.2.0" }',
        'apps/docs/content/docs/(developers)/(clients)/cli-reference.mdx':
            'The latest published package is `@postdot/cli@0.1.0`.',
        'apps/docs/content/docs/(developers)/(clients)/n8n.mdx':
            'The current package for self-hosted n8n is `0.2.0`.',
        'scripts/qualify-public-cli.ts':
            "package: { type: 'string', default: '@postdot/cli@0.2.0' },",
    }
    const file = (path: string) => files[path]
    expect(readPackageVersions(file)).toEqual({
        '@postdot/cli': '0.2.0',
        '@postdot/n8n-nodes-postdot': '0.2.0',
    })
    const mismatches = findPackagePinMismatches(readPackageVersions(file), file, pattern =>
        pattern in files ? [pattern] : []
    )
    expect(mismatches).toEqual([
        'apps/docs/content/docs/(developers)/(clients)/cli-reference.mdx:1: ' +
            'found @postdot/cli "0.1.0", expected "0.2.0"',
    ])
})

test('every published release names its release date', () => {
    const undated = parseReleaseSections(read(RELEASES_FILE) ?? '')
        .filter(section => section.digest !== null && section.released === null)
        .map(section => section.version)
    expect(undated).toEqual([])
})

const RELEASES = `## Separate Studio assets

Text.

## 0.1.0-alpha.16

- Released: pending
- Image: \`ghcr.io/postdot/postdot:0.1.0-alpha.16\`
- Manifest digest: \`pending\`
- [Matching source](https://github.com/postdot/postdot/tree/pending).
- [Publication and native acceptance](pending).
- This release ships with \`@postdot/cli\` \`0.1.0-alpha.12\` and
  \`@postdot/n8n-nodes-postdot\` \`0.1.0-alpha.7\`.

## 0.1.0-alpha.15

- Released: December 3, 2026
- Manifest digest: \`sha256:${'1'.repeat(64)}\`
- [Matching source](https://github.com/postdot/postdot/tree/${'a'.repeat(40)}).
- This release ships with \`@postdot/cli\` \`0.1.0-alpha.11\`.
`

test('a pending section is ignored until its digest is filled in', () => {
    expect(parseReleaseSections(RELEASES).map(section => section.version)).toEqual([
        '0.1.0-alpha.16',
        '0.1.0-alpha.15',
    ])
    expect(latestPublishedRelease(RELEASES)).toEqual({
        version: '0.1.0-alpha.15',
        tag: '0.1.0-alpha.15',
        digest: `sha256:${'1'.repeat(64)}`,
        source: 'a'.repeat(40),
    })
})

test('completing the pending section publishes it as the latest release', () => {
    const completed = completeReleaseSection(RELEASES, {
        version: '0.1.0-alpha.16',
        digest: `sha256:${'2'.repeat(64)}`,
        source: 'b'.repeat(40),
        run: 'https://github.com/postdot/postdot/actions/runs/1',
        cli: '0.1.0-alpha.12',
        n8n: '0.1.0-alpha.7',
        released: formatReleaseDate(new Date('2026-12-05T10:37:02Z')),
    })
    expect(parseReleaseSections(completed)[0]?.released).toBe('December 5, 2026')
    expect(latestPublishedRelease(completed)).toEqual({
        version: '0.1.0-alpha.16',
        tag: '0.1.0-alpha.16',
        digest: `sha256:${'2'.repeat(64)}`,
        source: 'b'.repeat(40),
    })
    expect(completed).toContain('`@postdot/cli` `0.1.0-alpha.12`')
    expect(completed).toContain(
        '[Publication and native acceptance](https://github.com/postdot/postdot/actions/runs/1)'
    )
    expect(() =>
        completeReleaseSection(completed, {
            version: '0.1.0-alpha.16',
            digest: `sha256:${'3'.repeat(64)}`,
            source: 'c'.repeat(40),
            run: 'x',
            cli: 'x',
            n8n: 'x',
            released: 'x',
        })
    ).toThrow('already has a digest')
})

test('replacing a pin rewrites only the captured value', () => {
    const pattern = /^POSTDOT_SOURCE=([0-9a-f]{40})$/gm
    expect(replacePin(`x\nPOSTDOT_SOURCE=${'a'.repeat(40)}\ny`, pattern, 'b'.repeat(40))).toBe(
        `x\nPOSTDOT_SOURCE=${'b'.repeat(40)}\ny`
    )
})
