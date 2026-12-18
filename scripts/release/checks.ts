/**
 * Mechanical release checks. Each check reads a gathered {@link ReleaseContext} and never
 * touches git, the network or the file system itself, so tests can feed it plain data.
 * The checklist in `.agents/skills/postdot-release/SKILL.md` names each check by its id.
 */

import {
    findBunPinMismatches,
    findPackagePinMismatches,
    findPinMismatches,
    parseReleaseSections,
    type PublishedRelease,
} from './pins'

export type CheckStatus = 'pass' | 'fail' | 'warn' | 'skip'

export interface CheckResult {
    id: string
    status: CheckStatus
    detail: string
}

export interface RepositoryMetadata {
    description: string
    homepage: string
    topics: string[]
}

export interface OrganizationMetadata {
    description: string
    blog: string
}

export interface ExpectedMetadata {
    repository: RepositoryMetadata
    organization: OrganizationMetadata
    brand: {
        /** Files whose content is the brand; any change needs the avatar and preview redone. */
        assets: string[]
        /** sha256 of the assets when the owner last confirmed avatar and social preview. */
        confirmedHash: string | null
    }
}

export interface RemoteState {
    repository?: RepositoryMetadata
    organization?: OrganizationMetadata
    /** dist-tags per npm package name. */
    distTags?: Record<string, Record<string, string>>
    /** Published versions per npm package name. */
    publishedVersions?: Record<string, string[]>
    /** Conclusion per CI job name for the checked commit; absent when no run was found. */
    ciJobs?: Record<string, string>
    /** Bun and lockfile freshness; absent when the commands could not be read. */
    dependencies?: DependencyState
}

export interface DependencyState {
    /** The latest stable Bun on npm. */
    bunLatest: string
    /** Entries `bun outdated -r` reports across workspaces. */
    outdated: { name: string; current: string; update: string; latest: string }[]
}

export interface ReleaseContext {
    /** Version being released, when known (`--version`). */
    target?: string
    previous: PublishedRelease
    /** Whether the checked commit contains `origin/main`. */
    containsMain: boolean
    /** Whether the tag `v<previous>` exists and its commit is on `origin/main`. */
    previousTag: { exists: boolean; onMain: boolean }
    targetTagExists: boolean
    /** Files changed and added between `v<previous>` and the checked commit. */
    changed: string[]
    added: string[]
    readFile: (file: string) => string | undefined
    listFiles: (pattern: string) => string[]
    /** Package versions at the previous tag and at the checked commit. */
    packages: { name: string; previous: string | null; onMain: string | null; current: string }[]
    pendingChangesets: string[]
    metadata: ExpectedMetadata
    brandHash: string
    remote?: RemoteState
}

export const MIGRATIONS_DIRECTORY = 'packages/db/migrations/'
export const CHANGESET_DIRECTORY = 'integrations/.changeset/'
export const DEFERRALS_FILE = '.github/deferred-dependencies.json'
export const RELEASES = 'apps/docs/content/docs/(self-hosting)/(deployment)/releases.mdx'

const pass = (id: string, detail: string): CheckResult => ({ id, status: 'pass', detail })
const fail = (id: string, detail: string): CheckResult => ({ id, status: 'fail', detail })
const warn = (id: string, detail: string): CheckResult => ({ id, status: 'warn', detail })
const skip = (id: string, detail: string): CheckResult => ({ id, status: 'skip', detail })

function touched(files: string[], prefixes: string[]): string[] {
    return files.filter(file => prefixes.some(prefix => file.startsWith(prefix)))
}

function listSome(files: string[], limit = 3): string {
    const shown = files.slice(0, limit).join(', ')
    return files.length > limit ? `${shown} and ${files.length - limit} more` : shown
}

export function checkBase(context: ReleaseContext): CheckResult {
    return context.containsMain
        ? pass('git.base', 'contains origin/main')
        : fail(
              'git.base',
              'merge or rebase origin/main first; the release must include all of main'
          )
}

export function checkPreviousTag(context: ReleaseContext): CheckResult {
    const tag = `v${context.previous.version}`
    if (!context.previousTag.exists) {
        return fail('release.previous-tag', `${tag} is missing; fetch tags or fix releases.mdx`)
    }
    if (!context.previousTag.onMain) {
        return fail(
            'release.previous-tag',
            `${tag} is not on origin/main; merge release PRs with a merge commit, never squash`
        )
    }
    return pass('release.previous-tag', `${tag} is on origin/main`)
}

export function checkTarget(context: ReleaseContext): CheckResult[] {
    const id = 'release.notes'
    if (!context.target) return [skip(id, 'pass --version to check the release section')]
    if (context.targetTagExists) return [fail(id, `v${context.target} already exists`)]
    const section = parseReleaseSections(context.readFile(RELEASES) ?? '').find(
        entry => entry.version === context.target
    )
    if (!section) return [fail(id, `add "## ${context.target}" to releases.mdx`)]
    const results: CheckResult[] = []
    const upgrade = `### Upgrade from ${context.previous.version}`
    results.push(
        section.body.includes(upgrade)
            ? pass(id, `section and "${upgrade}" present`)
            : fail(id, `the ${context.target} section needs "${upgrade}"`)
    )
    results.push(
        /^- Released: \S/m.test(section.body)
            ? pass('release.notes-date', 'section has a "- Released:" line')
            : fail(
                  'release.notes-date',
                  `add "- Released: pending" to the ${context.target} section; release:pins dates it`
              )
    )
    const migrations = migrationNumbers(context.added.filter(isMigration))
    if (migrations.length > 0) {
        const first = migrations[0] ?? ''
        const last = migrations.at(-1) ?? ''
        const named = section.body.includes(first) && section.body.includes(last)
        results.push(
            named
                ? pass('release.notes-migrations', `names migrations ${first} to ${last}`)
                : fail(
                      'release.notes-migrations',
                      `upgrade notes must name migrations ${first} to ${last}`
                  )
        )
    }
    for (const entry of context.packages) {
        if (entry.previous === entry.current) continue
        const mention = `\`${entry.name}\` \`${entry.current}\``
        results.push(
            section.body.replace(/\s+/g, ' ').includes(mention)
                ? pass('release.notes-packages', `names ${entry.name} ${entry.current}`)
                : fail('release.notes-packages', `release notes must say it ships with ${mention}`)
        )
    }
    return results
}

function isMigration(file: string): boolean {
    return file.startsWith(MIGRATIONS_DIRECTORY) && file.endsWith('.sql')
}

function migrationNumbers(files: string[]): string[] {
    return files
        .map(file => /^(\d{4})_/.exec(file.slice(MIGRATIONS_DIRECTORY.length))?.[1])
        .filter((value): value is string => value !== undefined)
        .sort()
}

export function checkMigrationSequence(migrations: string[]): CheckResult {
    const id = 'migrations.sequence'
    const names = migrations.map(file => file.slice(file.lastIndexOf('/') + 1)).sort()
    const malformed = names.filter(name => !/^\d{4}_[a-z0-9_]+\.sql$/.test(name))
    if (malformed.length > 0) return fail(id, `malformed names: ${listSome(malformed)}`)
    const numbers = names.map(name => Number(name.slice(0, 4)))
    for (const [index, number] of numbers.entries()) {
        if (number !== index) {
            const expected = String(index).padStart(4, '0')
            return number < index
                ? fail(id, `duplicate number ${names[index]?.slice(0, 4)}`)
                : fail(id, `gap: ${expected} is missing before ${names[index]}`)
        }
    }
    return pass(
        id,
        `${names.length} migrations, 0000 to ${String(names.length - 1).padStart(4, '0')}`
    )
}

/** Each migration declares its engine sections; SQLite and PostgreSQL go in pairs. */
export function checkMigrationEngines(files: { name: string; content: string }[]): CheckResult {
    const id = 'migrations.engines'
    const problems: string[] = []
    // `-maintenance` sections run outside the migration transaction (see the migrator); they
    // still belong to one engine, so they pair like their transactional counterparts.
    const engines = {
        sqlite: ['sqlite', 'sqlite-maintenance'],
        postgres: ['postgres', 'postgres-maintenance'],
    }
    for (const { name, content } of files) {
        const sections = new Set(
            [...content.matchAll(/^-- postdot:([\w-]+)\s*$/gm)].map(match => match[1])
        )
        if (sections.size === 0) problems.push(`${name} has no "-- postdot:" section`)
        for (const unknown of [...sections].filter(
            section => !['common', ...engines.sqlite, ...engines.postgres].includes(section ?? '')
        ))
            problems.push(`${name} has unknown section "${unknown}"`)
        const has = (engine: keyof typeof engines) =>
            engines[engine].some(section => sections.has(section))
        if (has('sqlite') !== has('postgres'))
            problems.push(`${name} has ${has('sqlite') ? 'SQLite' : 'PostgreSQL'} SQL only`)
    }
    return problems.length > 0
        ? fail(id, listSome(problems))
        : pass(id, `${files.length} migrations declare both engines or common SQL`)
}

/** New migrations create structure; rows come from the server so restores and transfers stay empty. */
export function checkMigrationSeeds(files: { name: string; content: string }[]): CheckResult {
    const id = 'migrations.no-seed'
    const seeded = files
        .filter(({ content }) =>
            /\binsert\s+(?:or\s+\w+\s+)?into\b[^;]*?\bvalues\b/i.test(
                // A trigger body inserts rows only when the server writes, never at migration time.
                stripSqlComments(content).replace(/\bcreate\s+trigger\b[\s\S]*?\bend\s*;/gi, '')
            )
        )
        .map(({ name }) => name)
    if (files.length === 0) return pass(id, 'no new migrations')
    return seeded.length > 0
        ? fail(id, `seeded rows in ${listSome(seeded)}; record them at runtime instead`)
        : pass(id, `${files.length} new migrations insert no rows`)
}

function stripSqlComments(sql: string): string {
    return sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
}

const PACKAGE_SOURCES = ['packages/cli/', 'integrations/cli/', 'integrations/n8n/']
const API_SOURCES = ['apps/api/src/modules/']

function isSource(file: string): boolean {
    return /\.(ts|tsx|mjs|js|json)$/.test(file) && !/\.test\.tsx?$/.test(file)
}

function addedChangesets(context: ReleaseContext): string[] {
    return context.added.filter(
        file =>
            file.startsWith(CHANGESET_DIRECTORY) &&
            file.endsWith('.md') &&
            !file.endsWith('README.md')
    )
}

export function checkChangesets(context: ReleaseContext): CheckResult[] {
    const packageChanges = touched(context.changed, PACKAGE_SOURCES)
        .filter(isSource)
        .filter(file => !/(?:^|\/)(?:package\.json|CHANGELOG\.md)$/.test(file))
    const apiChanges = touched(context.changed, API_SOURCES).filter(isSource)
    const changesets = addedChangesets(context)
    const results: CheckResult[] = []
    if (packageChanges.length === 0 && apiChanges.length === 0) {
        results.push(pass('changesets.coverage', 'no CLI, n8n or API source changed'))
    } else if (changesets.length === 0) {
        results.push(
            fail(
                'changesets.coverage',
                `${listSome([...packageChanges, ...apiChanges])} changed without a changeset`
            )
        )
    } else {
        results.push(
            pass('changesets.coverage', `${changesets.length} changesets since the previous tag`)
        )
    }
    results.push(
        context.pendingChangesets.length === 0
            ? pass('changesets.versioned', 'no pending changesets')
            : fail(
                  'changesets.versioned',
                  `run "bun run release:version": ${listSome(context.pendingChangesets)} pending`
              )
    )
    return results
}

/** Parity is reviewed by a person; these flags only say where to look. */
export function checkSurfaces(context: ReleaseContext): CheckResult[] {
    const api = touched(context.changed, API_SOURCES).filter(isSource)
    const cli = touched(context.changed, ['packages/cli/src/']).filter(isSource)
    const results: CheckResult[] = []
    const skills = touched(context.changed, ['skills/postdot/'])
    results.push(
        api.length === 0 || skills.length > 0
            ? pass('skills.api', api.length === 0 ? 'no API change' : 'skills/postdot updated')
            : fail('skills.api', `API changed (${listSome(api)}) but skills/postdot did not`)
    )
    const clientDocs = touched(context.changed, [
        'apps/docs/content/docs/(developers)/(clients)/',
        'integrations/cli/README.md',
    ])
    results.push(
        cli.length === 0 || clientDocs.length > 0
            ? pass('docs.clients', cli.length === 0 ? 'no CLI change' : 'client references updated')
            : fail('docs.clients', `CLI changed (${listSome(cli)}) but its reference did not`)
    )
    const migrations = context.added.filter(isMigration)
    const selfHosting = touched(context.changed, ['apps/docs/content/docs/(self-hosting)/'])
    results.push(
        migrations.length === 0 || selfHosting.length > 0
            ? pass('docs.self-hosting', 'self-hosting docs follow the migrations')
            : warn(
                  'docs.self-hosting',
                  'migrations added; check backup, transfer and upgrade pages'
              )
    )
    return results
}

export function checkPins(context: ReleaseContext): CheckResult {
    const mismatches = findPinMismatches(context.previous, context.readFile, context.listFiles)
    return mismatches.length === 0
        ? pass('pins.current', `every pin names ${context.previous.version}`)
        : fail('pins.current', listSome(mismatches, 5))
}

/**
 * The CLI reference, the n8n guide and the CLI qualification name their manifest version.
 * A release pull request versions the packages before it publishes them, so the version
 * already on `origin/main` also passes until `release:pins` rewrites the guides.
 */
export function checkPackagePins(context: ReleaseContext): CheckResult {
    const named = (versions: Record<string, string>) =>
        Object.entries(versions)
            .map(([name, version]) => `${name}@${version}`)
            .join(', ')
    const declared = Object.fromEntries(context.packages.map(entry => [entry.name, entry.current]))
    const published = Object.fromEntries(
        context.packages.map(entry => [entry.name, entry.onMain ?? entry.current])
    )
    const mismatches = findPackagePinMismatches(declared, context.readFile, context.listFiles)
    if (mismatches.length === 0) return pass('pins.packages', `the guides name ${named(declared)}`)
    const stale = findPackagePinMismatches(published, context.readFile, context.listFiles)
    if (stale.length === 0) {
        return pass('pins.packages', `the guides name the published ${named(published)}`)
    }
    return fail('pins.packages', listSome(mismatches, 5))
}

/** The runtime version is stated in the root manifest, the workspaces, the image and the docs. */
export function checkBunPins(context: ReleaseContext): CheckResult {
    const id = 'runtime.bun'
    const { expected, checked, mismatches } = findBunPinMismatches(
        context.readFile,
        context.listFiles
    )
    if (expected === undefined) return fail(id, mismatches[0] ?? 'no Bun pin')
    return mismatches.length === 0
        ? pass(id, `${checked} pins name Bun ${expected}`)
        : fail(id, listSome(mismatches, 5))
}

export interface DeferredEntry {
    name: string
    from: string
    to: string
    reason: string
}

/** Reads the deferral file; every problem names the entry that needs attention. */
export function readDeferrals(readFile: (file: string) => string | undefined): {
    entries: DeferredEntry[]
    problems: string[]
} {
    const content = readFile(DEFERRALS_FILE)
    if (content === undefined) return { entries: [], problems: [`add ${DEFERRALS_FILE}`] }
    let parsed: unknown
    try {
        parsed = JSON.parse(content)
    } catch {
        return { entries: [], problems: [`${DEFERRALS_FILE} is not valid JSON`] }
    }
    const deferred = (parsed as { deferred?: unknown } | null)?.deferred
    if (!Array.isArray(deferred)) {
        return { entries: [], problems: [`${DEFERRALS_FILE} needs a "deferred" array`] }
    }
    const entries: DeferredEntry[] = []
    const problems: string[] = []
    for (const value of deferred) {
        const entry = value as Partial<Record<keyof DeferredEntry, unknown>> | null
        const { name, from, to, reason } = entry ?? {}
        if (typeof name !== 'string' || !name.trim()) {
            problems.push('an entry has no "name"')
            continue
        }
        if (typeof from !== 'string' || typeof to !== 'string' || !from.trim() || !to.trim()) {
            problems.push(`${name} needs "from" and "to" versions`)
            continue
        }
        if (typeof reason !== 'string' || !reason.trim()) {
            problems.push(`${name} needs a reason that says why it waits`)
            continue
        }
        if (entries.some(previous => previous.name === name)) {
            problems.push(`${name} is listed twice`)
            continue
        }
        entries.push({ name, from, to, reason })
    }
    return { entries, problems }
}

export function checkDeferrals(context: ReleaseContext): CheckResult {
    const id = 'deps.deferrals'
    const { entries, problems } = readDeferrals(context.readFile)
    return problems.length === 0
        ? pass(id, `${entries.length} deferred updates recorded with a reason`)
        : fail(id, listSome(problems, 5))
}

/** Bun must be the latest stable, and `bun outdated` empty except for recorded deferrals. */
export function checkFreshness(context: ReleaseContext): CheckResult[] {
    const remote = context.remote
    if (!remote) return [skip('runtime.bun-latest', 'offline'), skip('deps.outdated', 'offline')]
    const dependencies = remote.dependencies
    if (!dependencies) {
        const detail = 'cannot read "npm view bun@latest version" or "bun outdated -r"'
        return [fail('runtime.bun-latest', detail), fail('deps.outdated', detail)]
    }
    const results: CheckResult[] = []
    const { expected } = findBunPinMismatches(context.readFile, context.listFiles)
    if (expected === undefined) {
        results.push(fail('runtime.bun-latest', 'no Bun pin in package.json'))
    } else if (expected === dependencies.bunLatest) {
        results.push(pass('runtime.bun-latest', `Bun ${expected} is the latest stable release`))
    } else {
        results.push(
            fail(
                'runtime.bun-latest',
                `the repository pins Bun ${expected}; latest is ${dependencies.bunLatest}`
            )
        )
    }
    const { entries } = readDeferrals(context.readFile)
    const deferred = new Map(entries.map(entry => [entry.name, entry]))
    // One package can be pinned at two currents (TypeScript 5.9 in mobile, 7.0.2
    // elsewhere); a deferral covers the package when its `from` is one of them.
    const currentsByName = new Map<string, Set<string>>()
    for (const entry of dependencies.outdated) {
        const currents = currentsByName.get(entry.name) ?? new Set<string>()
        currents.add(entry.current)
        currentsByName.set(entry.name, currents)
    }
    const unexpected = dependencies.outdated.filter(entry => {
        const accepted = deferred.get(entry.name)
        return (
            entry.update !== entry.current ||
            accepted === undefined ||
            !currentsByName.get(entry.name)?.has(accepted.from) ||
            accepted.to !== entry.latest
        )
    })
    const resolved = [...deferred.keys()].filter(
        name => !dependencies.outdated.some(entry => entry.name === name)
    )
    if (dependencies.outdated.length === 0) {
        results.push(pass('deps.outdated', 'every workspace is on its latest compatible version'))
    } else if (unexpected.length > 0) {
        const listed = [
            ...new Set(
                unexpected.map(entry => {
                    const target = entry.update !== entry.current ? entry.update : entry.latest
                    return `${entry.name} ${entry.current} -> ${target}`
                })
            ),
        ]
        results.push(fail('deps.outdated', `update or record: ${listSome(listed, 4)}`))
    } else {
        results.push(pass('deps.outdated', 'all outdated versions have a recorded deferral'))
    }
    if (resolved.length > 0) {
        results.push(
            warn('deps.deferrals-stale', `no longer outdated, remove: ${listSome(resolved, 4)}`)
        )
    }
    return results
}

export function checkBrand(context: ReleaseContext): CheckResult {
    const id = 'github.brand'
    const confirmed = context.metadata.brand.confirmedHash
    if (confirmed === context.brandHash)
        return pass(id, 'avatar and social preview match the brand')
    return fail(
        id,
        confirmed === null
            ? 'owner has not confirmed the organization avatar and social preview for this brand'
            : 'brand assets changed; owner updates the organization avatar and social preview'
    )
}

function sameTopics(left: string[], right: string[]): boolean {
    return [...left].sort().join(',') === [...right].sort().join(',')
}

export function checkRemote(context: ReleaseContext): CheckResult[] {
    const remote = context.remote
    if (!remote) {
        return [
            'github.repository',
            'github.organization',
            'npm.dist-tags',
            'npm.versions',
            'ci.head',
        ].map(id => skip(id, 'offline'))
    }
    const results: CheckResult[] = []
    const expected = context.metadata
    if (remote.repository) {
        const differences = [
            remote.repository.description !== expected.repository.description && 'description',
            remote.repository.homepage !== expected.repository.homepage && 'homepage',
            !sameTopics(remote.repository.topics, expected.repository.topics) && 'topics',
        ].filter(Boolean)
        results.push(
            differences.length === 0
                ? pass('github.repository', 'description, homepage and topics match')
                : fail('github.repository', `differs: ${differences.join(', ')}`)
        )
    } else results.push(fail('github.repository', 'not readable; check gh access or use --offline'))
    if (remote.organization) {
        const differences = [
            remote.organization.description !== expected.organization.description && 'description',
            remote.organization.blog !== expected.organization.blog && 'blog',
        ].filter(Boolean)
        results.push(
            differences.length === 0
                ? pass('github.organization', 'description and website match')
                : fail('github.organization', `differs: ${differences.join(', ')}`)
        )
    } else
        results.push(fail('github.organization', 'not readable; check gh access or use --offline'))
    if (context.packages.every(entry => remote.distTags?.[entry.name]?.latest) && remote.distTags) {
        const stale = Object.entries(remote.distTags)
            .filter(([, tags]) => tags.alpha !== undefined && tags.alpha !== tags.latest)
            .map(([name, tags]) => `${name} alpha ${tags.alpha} != latest ${tags.latest}`)
        results.push(
            stale.length === 0
                ? pass('npm.dist-tags', '"alpha" equals "latest" or is absent')
                : fail('npm.dist-tags', stale.join('; '))
        )
    } else results.push(fail('npm.dist-tags', 'cannot read latest from npm for every package'))
    const versioned = context.packages.filter(entry => entry.onMain !== entry.current)
    if (context.pendingChangesets.length > 0) {
        results.push(skip('npm.versions', 'version the packages first'))
    } else if (versioned.length === 0) {
        results.push(pass('npm.versions', 'no package release in this window'))
    } else if (versioned.every(entry => remote.publishedVersions?.[entry.name])) {
        const published = versioned.filter(entry =>
            remote.publishedVersions?.[entry.name]?.includes(entry.current)
        )
        results.push(
            published.length === 0
                ? pass('npm.versions', 'the versioned packages are not on npm yet')
                : fail(
                      'npm.versions',
                      `${published.map(entry => `${entry.name}@${entry.current}`).join(', ')} already published; choose an unused version`
                  )
        )
    } else
        results.push(
            fail('npm.versions', 'cannot read published versions for every changed package')
        )
    if (remote.ciJobs) {
        const failed = Object.entries(remote.ciJobs).filter(
            ([, conclusion]) => !['success', 'skipped'].includes(conclusion)
        )
        const upgrade = remote.ciJobs['Upgrade from the previous release']
        if (failed.length > 0) {
            results.push(
                fail(
                    'ci.head',
                    failed.map(([name, conclusion]) => `${name}: ${conclusion}`).join('; ')
                )
            )
        } else if (remote.ciJobs.Verify !== 'success') {
            results.push(fail('ci.head', 'the Verify job did not pass'))
        } else if (upgrade !== 'success') {
            results.push(fail('ci.head', 'CI passed but upgrade acceptance did not run'))
        } else results.push(pass('ci.head', 'CI and upgrade acceptance passed on this commit'))
    } else results.push(fail('ci.head', 'no completed CI run for this commit; push and wait'))
    return results
}

export function runChecks(
    context: ReleaseContext,
    migrations: {
        all: string[]
        added: { name: string; content: string }[]
        contents: { name: string; content: string }[]
    }
): CheckResult[] {
    return [
        checkBase(context),
        checkPreviousTag(context),
        ...checkTarget(context),
        checkMigrationSequence(migrations.all),
        checkMigrationEngines(migrations.contents),
        checkMigrationSeeds(migrations.added),
        ...checkChangesets(context),
        ...checkSurfaces(context),
        checkPins(context),
        checkPackagePins(context),
        checkBunPins(context),
        checkDeferrals(context),
        ...checkFreshness(context),
        checkBrand(context),
        ...checkRemote(context),
    ]
}

export function formatTable(results: CheckResult[]): string {
    const width = Math.max(...results.map(result => result.id.length), 5)
    const label: Record<CheckStatus, string> = {
        pass: 'PASS',
        fail: 'FAIL',
        warn: 'WARN',
        skip: 'SKIP',
    }
    const rows = results.map(
        result => `${label[result.status].padEnd(5)}  ${result.id.padEnd(width)}  ${result.detail}`
    )
    return [`STATE  ${'CHECK'.padEnd(width)}  DETAIL`, ...rows].join('\n')
}
