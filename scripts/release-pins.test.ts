import { expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
    completeReleaseSection,
    findPinMismatches,
    latestPublishedRelease,
    parseReleaseSections,
    RELEASES_FILE,
    replacePin,
    resolveRuleFiles,
} from './release/pins'

const ROOT = resolve(import.meta.dir, '..')

function read(file: string): string | undefined {
    const path = resolve(ROOT, file)
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined
}

test('every current release pin matches the latest release in releases.mdx', () => {
    const latest = latestPublishedRelease(read(RELEASES_FILE) ?? '')
    expect(findPinMismatches(latest, read, file => resolveRuleFiles(file, ROOT))).toEqual([])
})

const RELEASES = `## Separate Studio assets

Text.

## 0.1.0-alpha.16

- Image: \`ghcr.io/postdot/postdot:0.1.0-alpha.16\`
- Manifest digest: \`pending\`
- [Matching source](https://github.com/postdot/postdot/tree/pending).
- [Publication and native acceptance](pending).
- This release ships with \`@postdot/cli\` \`0.1.0-alpha.12\` and
  \`@postdot/n8n-nodes-postdot\` \`0.1.0-alpha.7\`.

## 0.1.0-alpha.15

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
    })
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
        })
    ).toThrow('already has a digest')
})

test('replacing a pin rewrites only the captured value', () => {
    const pattern = /^POSTDOT_SOURCE=([0-9a-f]{40})$/gm
    expect(replacePin(`x\nPOSTDOT_SOURCE=${'a'.repeat(40)}\ny`, pattern, 'b'.repeat(40))).toBe(
        `x\nPOSTDOT_SOURCE=${'b'.repeat(40)}\ny`
    )
})
