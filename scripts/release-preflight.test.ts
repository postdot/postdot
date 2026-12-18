import { describe, expect, it } from 'bun:test'

import {
    checkBase,
    checkBrand,
    checkBunPins,
    checkChangesets,
    checkPackagePins,
    checkDeferrals,
    checkFreshness,
    checkMigrationEngines,
    checkMigrationSeeds,
    checkMigrationSequence,
    checkPins,
    checkPreviousTag,
    checkRemote,
    checkSurfaces,
    checkTarget,
    DEFERRALS_FILE,
    formatTable,
    RELEASES,
    type ReleaseContext,
} from './release/checks'

const digest = `sha256:${'1'.repeat(64)}`
const source = 'a'.repeat(40)

function context(overrides: Partial<ReleaseContext> = {}): ReleaseContext {
    const files: Record<string, string> = {
        [RELEASES]: `## 0.1.0-alpha.16\n\n- Released: pending\n- Manifest digest: \`pending\`\n- This release ships with \`@postdot/cli\`\n  \`0.1.0-alpha.12\`.\n\n### Upgrade from 0.1.0-alpha.15\n\nApplies migrations 0036 through 0037.\n\n## 0.1.0-alpha.15\n\n- Manifest digest: \`${digest}\`\n`,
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
            'release.notes-date:pass',
            'release.notes-migrations:pass',
            'release.notes-packages:pass',
        ])
    })

    it('names what is missing', () => {
        const undated = context()
        const results = checkTarget(
            context({
                readFile: file => undated.readFile(file)?.replace('- Released: pending\n', ''),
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
            'release.notes-date:fail',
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
        const concurrent = {
            name: '0005_e.sql',
            content: '-- postdot:sqlite\nX;\n-- postdot:postgres-maintenance\nY;',
        }
        const maintenanceOnly = {
            name: '0006_f.sql',
            content: '-- postdot:common\nX;\n-- postdot:postgres-maintenance\nY;',
        }
        expect(checkMigrationEngines([common, both, concurrent]).status).toBe('pass')
        expect(checkMigrationEngines([maintenanceOnly]).detail).toContain(
            '0006_f.sql has PostgreSQL SQL only'
        )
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
        const trigger = {
            name: '0007_g.sql',
            content:
                'CREATE TRIGGER g_insert AFTER INSERT ON g BEGIN\n    INSERT INTO g_fts (rowid, terms) VALUES (new.rowid, new.terms);\nEND;',
        }
        expect(checkMigrationSeeds([rebuild, trigger]).status).toBe('pass')
        expect(checkMigrationSeeds([trigger, seed]).detail).toContain('0006_f.sql')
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

    const guides = (cli: string, n8n: string) => {
        const files: Record<string, string> = {
            'apps/docs/content/docs/(developers)/(clients)/cli-reference.mdx': `The latest published package is \`@postdot/cli@${cli}\`.`,
            'apps/docs/content/docs/(developers)/(clients)/n8n.mdx': `The current package for self-hosted n8n is \`${n8n}\`.`,
            'scripts/qualify-public-cli.ts': `package: { type: 'string', default: '@postdot/cli@${cli}' },`,
        }
        return {
            readFile: (file: string) => files[file],
            listFiles: (pattern: string) => (pattern in files ? [pattern] : []),
        }
    }
    const versioned = (current: string, onMain: string) => [
        { name: '@postdot/cli', previous: onMain, onMain, current },
        { name: '@postdot/n8n-nodes-postdot', previous: onMain, onMain, current },
    ]

    it('passes while the guides name the version each manifest publishes', () => {
        const result = checkPackagePins(
            context({ packages: versioned('0.2.0', '0.1.0'), ...guides('0.2.0', '0.2.0') })
        )
        expect(result.status).toBe('pass')
        expect(result.detail).toContain('@postdot/cli@0.2.0, @postdot/n8n-nodes-postdot@0.2.0')
    })

    it('accepts the published version until release:pins rewrites a release branch', () => {
        const result = checkPackagePins(
            context({ packages: versioned('0.2.0', '0.1.0'), ...guides('0.1.0', '0.1.0') })
        )
        expect(result.status).toBe('pass')
        expect(result.detail).toContain('the guides name the published')
    })

    it('reports a guide that names another package version', () => {
        const result = checkPackagePins(
            context({ packages: versioned('0.2.0', '0.2.0'), ...guides('0.2.0', '0.1.0-alpha.6') })
        )
        expect(result.status).toBe('fail')
        expect(result.detail).toContain(
            'n8n.mdx:1: found @postdot/n8n-nodes-postdot "0.1.0-alpha.6", expected "0.2.0"'
        )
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
    const changesets = {
        added: ['integrations/.changeset/pre/a.md'],
    }

    it('passes when metadata, npm and CI agree', () => {
        expect(statuses(checkRemote(context({ remote, ...changesets })))).toEqual([
            'github.repository:pass',
            'github.organization:pass',
            'npm.dist-tags:pass',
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
            'npm.versions:fail',
            'ci.head:fail',
        ])
        expect(results[0]?.detail).toBe('differs: homepage')
        expect(results[2]?.detail).toContain('alpha 0.1.0-alpha.9 != latest 0.1.0-alpha.12')
        expect(results[4]?.detail).toContain('upgrade acceptance did not run')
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

describe('dependency freshness', () => {
    const contributing = 'apps/docs/content/docs/(developers)/(architecture)/contributing.mdx'
    const manifests: Record<string, string> = {
        'package.json': '{ "engines": { "bun": ">=1.4.5" }, "packageManager": "bun@1.4.5" }',
        'apps/api/package.json': '{ "engines": { "bun": ">=1.4.5" } }',
        'apps/web/package.json': '{ "engines": { "bun": ">=1.4.5" } }',
        'packages/core/package.json': '{ "engines": { "bun": ">=1.4.5" } }',
        'services/telemetry/package.json': '{ "engines": { "bun": ">=1.4.5" } }',
        Dockerfile: 'FROM oven/bun:1.4.5 AS build\nFROM oven/bun:1.4.5-slim\n',
        [contributing]:
            "You'll need Bun 1.4.5 or newer, as the repository's `engines` field requires.",
    }
    const listFiles = (pattern: string) => {
        if (pattern === 'apps/*/package.json')
            return ['apps/api/package.json', 'apps/web/package.json']
        if (pattern === 'packages/*/package.json') return ['packages/core/package.json']
        if (pattern === 'services/*/package.json') return ['services/telemetry/package.json']
        return pattern.includes('*') ? [] : [pattern]
    }
    const pinned = (files: Record<string, string> = manifests) =>
        context({ readFile: file => files[file], listFiles })

    it('passes when every Bun pin names the root packageManager version', () => {
        const result = checkBunPins(pinned())
        expect(result.status).toBe('pass')
        expect(result.detail).toContain('Bun 1.4.5')
    })

    it('names the file and line that states another Bun version', () => {
        const result = checkBunPins(
            pinned({ ...manifests, Dockerfile: 'FROM oven/bun:1.4.4 AS build\n' })
        )
        expect(result.status).toBe('fail')
        expect(result.detail).toContain('Dockerfile:1: found Bun "1.4.4"')
    })

    it('fails when one Docker stage uses an unpinned Bun image', () => {
        const result = checkBunPins(
            pinned({
                ...manifests,
                Dockerfile: 'FROM oven/bun:canary AS build\nFROM oven/bun:1.4.5-slim\n',
            })
        )
        expect(result.status).toBe('fail')
    })

    it('fails when a Bun pin disappears from a file it lives in', () => {
        const missingFile = { ...manifests }
        delete missingFile[contributing]
        expect(checkBunPins(pinned(missingFile)).detail).toContain(`${contributing}: missing`)
        expect(
            checkBunPins(
                context({
                    readFile: file => manifests[file],
                    listFiles: pattern => (pattern === contributing ? [] : listFiles(pattern)),
                })
            ).detail
        ).toContain(`${contributing}: matched no files`)
    })

    const deferrals = (deferred: unknown[]) =>
        JSON.stringify({ reviewed: '2026-12-05', issue: 78, deferred })
    const deferredEntry = {
        name: 'marked',
        from: '17.0.6',
        to: '18.4.0',
        reason: 'The editor block structure changes with the token trimming in v18.',
    }
    const deferred = (content: string | undefined) =>
        context({
            readFile: file => (file === DEFERRALS_FILE ? content : manifests[file]),
            listFiles,
        })

    it('accepts a deferral that names both versions and its reason', () => {
        const result = checkDeferrals(deferred(deferrals([deferredEntry])))
        expect(result.status).toBe('pass')
        expect(result.detail).toContain('1 deferred updates')
    })

    it('refuses a deferral without a reason, duplicates and malformed files', () => {
        const unreasoned = checkDeferrals(deferred(deferrals([{ ...deferredEntry, reason: '' }])))
        expect(unreasoned.status).toBe('fail')
        expect(unreasoned.detail).toContain('marked needs a reason')
        expect(
            checkDeferrals(deferred(deferrals([deferredEntry, deferredEntry]))).detail
        ).toContain('listed twice')
        expect(checkDeferrals(deferred('{')).detail).toContain('not valid JSON')
        expect(checkDeferrals(deferred(undefined)).detail).toContain(DEFERRALS_FILE)
    })

    const freshness = (
        dependencies:
            | {
                  bunLatest: string
                  outdated: { name: string; current: string; update: string; latest: string }[]
              }
            | undefined,
        entries: unknown[] = []
    ) =>
        context({
            readFile: file => (file === DEFERRALS_FILE ? deferrals(entries) : manifests[file]),
            listFiles,
            remote: { dependencies },
        })

    it('passes when Bun is the latest stable and nothing is outdated', () => {
        expect(statuses(checkFreshness(freshness({ bunLatest: '1.4.5', outdated: [] })))).toEqual([
            'runtime.bun-latest:pass',
            'deps.outdated:pass',
        ])
    })

    it('fails a newer stable Bun, an unrecorded update and passes a recorded one', () => {
        expect(statuses(checkFreshness(freshness({ bunLatest: '1.4.6', outdated: [] })))[0]).toBe(
            'runtime.bun-latest:fail'
        )
        const marked = { name: 'marked', current: '17.0.6', update: '17.0.6', latest: '18.4.0' }
        const unrecorded = checkFreshness(freshness({ bunLatest: '1.4.5', outdated: [marked] }))
        expect(statuses(unrecorded)[1]).toBe('deps.outdated:fail')
        expect(unrecorded[1]?.detail).toContain('marked 17.0.6 -> 18.4.0')
        expect(
            statuses(
                checkFreshness(
                    freshness({ bunLatest: '1.4.5', outdated: [marked] }, [deferredEntry])
                )
            )
        ).toEqual(['runtime.bun-latest:pass', 'deps.outdated:pass'])
    })

    it('requires renewed review when a deferred package has a new target', () => {
        const outdated = [{ name: 'marked', current: '17.0.6', update: '17.0.6', latest: '18.4.1' }]
        const results = checkFreshness(freshness({ bunLatest: '1.4.5', outdated }, [deferredEntry]))
        expect(statuses(results)).toContain('deps.outdated:fail')
    })

    it('covers two currents of one package under a single deferral', () => {
        const outdated = [
            { name: 'marked', current: '17.0.6', update: '17.0.6', latest: '18.4.0' },
            { name: 'marked', current: '16.0.0', update: '16.0.0', latest: '18.4.0' },
        ]
        expect(
            statuses(checkFreshness(freshness({ bunLatest: '1.4.5', outdated }, [deferredEntry])))
        ).toEqual(['runtime.bun-latest:pass', 'deps.outdated:pass'])
        const drifted = checkFreshness(
            freshness({ bunLatest: '1.4.5', outdated }, [{ ...deferredEntry, from: '15.0.0' }])
        )
        expect(statuses(drifted)).toContain('deps.outdated:fail')
    })

    it('requires a compatible update even when the latest major is deferred', () => {
        const outdated = [
            {
                name: 'marked',
                current: '17.0.6',
                update: '17.0.7',
                latest: '18.4.0',
            },
        ]
        const results = checkFreshness(freshness({ bunLatest: '1.4.5', outdated }, [deferredEntry]))
        expect(statuses(results)).toContain('deps.outdated:fail')
    })

    it('rejects invalid deferral values without crashing preflight', () => {
        for (const entry of [
            null,
            { ...deferredEntry, reason: 123 },
            { ...deferredEntry, from: {} },
        ]) {
            expect(checkDeferrals(deferred(deferrals([entry]))).status).toBe('fail')
        }
    })

    it('fails when one workspace loses its Bun engine pin', () => {
        const result = checkBunPins(pinned({ ...manifests, 'apps/web/package.json': '{}' }))
        expect(result.status).toBe('fail')
    })

    it('fails when the root Bun engine differs from the package manager', () => {
        const result = checkBunPins(
            pinned({
                ...manifests,
                'package.json': '{"packageManager":"bun@1.4.5","engines":{"bun":">=1.4.4"}}',
            })
        )
        expect(result.status).toBe('fail')
    })

    it('warns about a deferral that is no longer outdated', () => {
        const results = checkFreshness(
            freshness({ bunLatest: '1.4.5', outdated: [] }, [deferredEntry])
        )
        expect(statuses(results)).toEqual([
            'runtime.bun-latest:pass',
            'deps.outdated:pass',
            'deps.deferrals-stale:warn',
        ])
    })

    it('fails closed when the registry or the lockfile cannot be read', () => {
        const results = checkFreshness(freshness(undefined))
        expect(statuses(results)).toEqual(['runtime.bun-latest:fail', 'deps.outdated:fail'])
        expect(results[0]?.detail).toContain('cannot read')
        expect(checkFreshness(context()).every(result => result.status === 'skip')).toBe(true)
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
