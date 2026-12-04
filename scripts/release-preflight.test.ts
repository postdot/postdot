import { describe, expect, it } from 'bun:test'

import {
    checkBase,
    checkBrand,
    checkChangesets,
    checkMigrationEngines,
    checkMigrationSeeds,
    checkMigrationSequence,
    checkPins,
    checkPreviousTag,
    checkRemote,
    checkSurfaces,
    checkTarget,
    formatTable,
    RELEASES,
    type ReleaseContext,
} from './release/checks'

const digest = `sha256:${'1'.repeat(64)}`
const source = 'a'.repeat(40)

function context(overrides: Partial<ReleaseContext> = {}): ReleaseContext {
    const files: Record<string, string> = {
        [RELEASES]: `## 0.1.0-alpha.16\n\n- Manifest digest: \`pending\`\n- This release ships with \`@postdot/cli\`\n  \`0.1.0-alpha.12\`.\n\n### Upgrade from 0.1.0-alpha.15\n\nApplies migrations 0036 through 0037.\n\n## 0.1.0-alpha.15\n\n- Manifest digest: \`${digest}\`\n`,
    }
    return {
        target: '0.1.0-alpha.16',
        previous: { version: '0.1.0-alpha.15', tag: '0.1.0-alpha.15', digest, source },
        containsMain: true,
        previousTag: { exists: true, onMain: true },
        targetTagExists: false,
        changed: [],
        added: [],
        readFile: file => files[file],
        listFiles: () => [],
        packages: [
            {
                name: '@postdot/cli',
                previous: '0.1.0-alpha.11',
                onMain: '0.1.0-alpha.11',
                current: '0.1.0-alpha.12',
            },
        ],
        pendingChangesets: [],
        metadata: {
            repository: {
                description: 'Social publishing.',
                homepage: 'https://postdot.app',
                topics: ['a', 'b'],
            },
            organization: { description: 'Social publishing.', blog: 'https://postdot.app' },
            brand: { assets: [], confirmedHash: 'brand' },
        },
        brandHash: 'brand',
        ...overrides,
    }
}

const statuses = (results: { id: string; status: string }[]) =>
    results.map(result => `${result.id}:${result.status}`)

describe('git and tags', () => {
    it('requires the release to contain origin/main', () => {
        expect(checkBase(context()).status).toBe('pass')
        expect(checkBase(context({ containsMain: false })).status).toBe('fail')
    })

    it('refuses a previous tag that a squash merge left off main', () => {
        expect(checkPreviousTag(context()).status).toBe('pass')
        const squashed = checkPreviousTag(context({ previousTag: { exists: true, onMain: false } }))
        expect(squashed.status).toBe('fail')
        expect(squashed.detail).toContain('merge commit')
        expect(
            checkPreviousTag(context({ previousTag: { exists: false, onMain: false } })).status
        ).toBe('fail')
    })
})

describe('release notes', () => {
    it('accepts a section with its upgrade path, migration range and package versions', () => {
        const results = checkTarget(
            context({
                added: ['packages/db/migrations/0036_a.sql', 'packages/db/migrations/0037_b.sql'],
            })
        )
        expect(statuses(results)).toEqual([
            'release.notes:pass',
            'release.notes-migrations:pass',
            'release.notes-packages:pass',
        ])
    })

    it('names what is missing', () => {
        const results = checkTarget(
            context({
                added: ['packages/db/migrations/0038_c.sql'],
                packages: [
                    {
                        name: '@postdot/n8n-nodes-postdot',
                        previous: '0.1.0-alpha.6',
                        onMain: '0.1.0-alpha.6',
                        current: '0.1.0-alpha.7',
                    },
                ],
            })
        )
        expect(statuses(results)).toEqual([
            'release.notes:pass',
            'release.notes-migrations:fail',
            'release.notes-packages:fail',
        ])
    })

    it('fails without a section, with a used tag, and skips without a version', () => {
        expect(checkTarget(context({ target: '0.1.0-alpha.17' }))[0]?.status).toBe('fail')
        expect(checkTarget(context({ targetTagExists: true }))[0]?.detail).toContain(
            'already exists'
        )
        expect(checkTarget(context({ target: undefined }))[0]?.status).toBe('skip')
    })
})

describe('migrations', () => {
    const named = (...names: string[]) => names.map(name => `packages/db/migrations/${name}`)

    it('accepts contiguous numbering and reports gaps, duplicates and malformed names', () => {
        expect(checkMigrationSequence(named('0000_a.sql', '0001_b.sql')).status).toBe('pass')
        expect(checkMigrationSequence(named('0000_a.sql', '0002_b.sql')).detail).toContain(
            '0001 is missing'
        )
        expect(
            checkMigrationSequence(named('0000_a.sql', '0001_b.sql', '0001_c.sql')).detail
        ).toContain('duplicate number 0001')
        expect(checkMigrationSequence(named('0000_a.sql', '1_b.sql')).detail).toContain('malformed')
    })

    it('requires SQLite and PostgreSQL sections to come in pairs', () => {
        const common = {
            name: '0001_a.sql',
            content: '-- postdot:common\nCREATE TABLE a (id text);',
        }
        const both = {
            name: '0002_b.sql',
            content: '-- postdot:sqlite\nX;\n-- postdot:postgres\nY;',
        }
        const sqliteOnly = { name: '0003_c.sql', content: '-- postdot:sqlite\nX;' }
        const unmarked = { name: '0004_d.sql', content: 'CREATE TABLE d (id text);' }
        expect(checkMigrationEngines([common, both]).status).toBe('pass')
        const result = checkMigrationEngines([sqliteOnly, unmarked])
        expect(result.status).toBe('fail')
        expect(result.detail).toContain('0003_c.sql has SQLite SQL only')
        expect(result.detail).toContain('0004_d.sql has no')
    })

    it('refuses seeded rows but allows copying rows during a table rebuild', () => {
        const rebuild = {
            name: '0005_e.sql',
            content: 'INSERT INTO e_new (id) SELECT id FROM e; -- values are copied',
        }
        const seed = { name: '0006_f.sql', content: "INSERT OR IGNORE INTO f (id) VALUES ('x');" }
        expect(checkMigrationSeeds([rebuild]).status).toBe('pass')
        expect(checkMigrationSeeds([rebuild, seed]).detail).toContain('0006_f.sql')
        expect(checkMigrationSeeds([]).status).toBe('pass')
    })
})

describe('changesets and surfaces', () => {
    it('requires a changeset when the CLI or the API changed, and versioned changesets', () => {
        const changed = ['packages/cli/src/posts.ts', 'apps/api/src/modules/projects/routes.ts']
        expect(statuses(checkChangesets(context({ changed })))).toEqual([
            'changesets.coverage:fail',
            'changesets.versioned:pass',
        ])
        expect(
            statuses(
                checkChangesets(
                    context({
                        changed,
                        added: ['integrations/.changeset/pre/posts.md'],
                        pendingChangesets: ['integrations/.changeset/other.md'],
                    })
                )
            )
        ).toEqual(['changesets.coverage:pass', 'changesets.versioned:fail'])
    })

    it('ignores tests and version bumps when deciding a changeset is needed', () => {
        const changed = ['packages/cli/src/posts.test.ts', 'integrations/cli/package.json']
        expect(checkChangesets(context({ changed }))[0]?.status).toBe('pass')
    })

    it('flags API and CLI changes whose skill or reference did not move', () => {
        const changed = ['apps/api/src/modules/projects/routes.ts', 'packages/cli/src/posts.ts']
        expect(statuses(checkSurfaces(context({ changed })))).toEqual([
            'skills.api:fail',
            'docs.clients:fail',
            'docs.self-hosting:pass',
        ])
        const documented = [
            ...changed,
            'skills/postdot/references/api.md',
            'apps/docs/content/docs/(developers)/(clients)/cli-reference.mdx',
        ]
        expect(statuses(checkSurfaces(context({ changed: documented })))).toEqual([
            'skills.api:pass',
            'docs.clients:pass',
            'docs.self-hosting:pass',
        ])
        expect(
            checkSurfaces(context({ added: ['packages/db/migrations/0036_a.sql'] }))[2]?.status
        ).toBe('warn')
    })
})

describe('pins and brand', () => {
    it('reports pins that name another release', () => {
        const files: Record<string, string> = {
            'compose.env.example': 'POSTDOT_IMAGE=ghcr.io/postdot/postdot:0.1.0-alpha.14\n',
        }
        const result = checkPins(
            context({
                readFile: file => files[file],
                listFiles: pattern => (pattern === 'compose.env.example' ? [pattern] : []),
            })
        )
        expect(result.status).toBe('fail')
        expect(result.detail).toContain('compose.env.example:1: found tag "0.1.0-alpha.14"')
    })

    it('fails until the owner confirms avatar and preview for the current brand', () => {
        expect(checkBrand(context()).status).toBe('pass')
        expect(checkBrand(context({ brandHash: 'new' })).detail).toContain('brand assets changed')
        const unconfirmed = context()
        unconfirmed.metadata.brand.confirmedHash = null
        expect(checkBrand(unconfirmed).detail).toContain('has not confirmed')
    })
})

describe('remote state', () => {
    const remote = {
        repository: {
            description: 'Social publishing.',
            homepage: 'https://postdot.app',
            topics: ['b', 'a'],
        },
        organization: { description: 'Social publishing.', blog: 'https://postdot.app' },
        distTags: { '@postdot/cli': { latest: '0.1.0-alpha.11' } },
        publishedVersions: { '@postdot/cli': ['0.1.0-alpha.11'] },
        ciJobs: { Verify: 'success', 'Upgrade from the previous release': 'success' },
    }
    const packageFiles: Record<string, string> = {
        'apps/docs/content/docs/(developers)/(clients)/cli-reference.mdx':
            'The latest published package is `@postdot/cli@0.1.0-alpha.11`.',
        'scripts/qualify-public-cli.ts':
            "package: { type: 'string', default: '@postdot/cli@0.1.0-alpha.11' },",
    }
    const changesets = {
        added: ['integrations/.changeset/pre/a.md'],
        readFile: (file: string) => packageFiles[file],
        listFiles: (pattern: string) => (pattern in packageFiles ? [pattern] : []),
    }

    it('passes when metadata, npm and CI agree', () => {
        expect(statuses(checkRemote(context({ remote, ...changesets })))).toEqual([
            'github.repository:pass',
            'github.organization:pass',
            'npm.dist-tags:pass',
            'npm.pins:pass',
            'npm.versions:pass',
            'ci.head:pass',
        ])
    })

    it('reports drift, stale dist-tags, unversioned packages and missing upgrade acceptance', () => {
        const drifted = {
            ...remote,
            repository: { ...remote.repository, homepage: 'https://example.com' },
            organization: { ...remote.organization, description: 'Old.' },
            distTags: { '@postdot/cli': { latest: '0.1.0-alpha.12', alpha: '0.1.0-alpha.9' } },
            publishedVersions: { '@postdot/cli': ['0.1.0-alpha.12'] },
            ciJobs: { Verify: 'success' },
        }
        const results = checkRemote(context({ remote: drifted, ...changesets }))
        expect(statuses(results)).toEqual([
            'github.repository:fail',
            'github.organization:fail',
            'npm.dist-tags:fail',
            'npm.pins:fail',
            'npm.versions:fail',
            'ci.head:fail',
        ])
        expect(results[0]?.detail).toBe('differs: homepage')
        expect(results[3]?.detail).toContain('expected "0.1.0-alpha.12"')
        expect(results[5]?.detail).toContain('upgrade acceptance did not run')
    })

    it('fails closed on missing registry data and accepts an unchanged published package', () => {
        const version = context().packages[0]!
        const unchanged = { ...version, onMain: version.current }
        expect(
            checkRemote(context({ remote: { ...remote, publishedVersions: {} } }))
        ).toContainEqual({
            id: 'npm.versions',
            status: 'fail',
            detail: 'cannot read published versions for every changed package',
        })
        expect(checkRemote(context({ remote, packages: [unchanged] }))).toContainEqual({
            id: 'npm.versions',
            status: 'pass',
            detail: 'no package release in this window',
        })
    })

    it('skips every remote check offline', () => {
        expect(checkRemote(context()).every(result => result.status === 'skip')).toBe(true)
    })
})

it('prints one row per check', () => {
    const table = formatTable([
        { id: 'git.base', status: 'pass', detail: 'ok' },
        { id: 'pins.current', status: 'fail', detail: 'stale' },
    ])
    expect(table.split('\n')).toEqual([
        'STATE  CHECK         DETAIL',
        'PASS   git.base      ok',
        'FAIL   pins.current  stale',
    ])
})
