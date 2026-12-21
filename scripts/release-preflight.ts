/**
 * Checks everything about a release that a script can check, against origin/main and the
 * previous release tag, and prints a pass/fail table. Exits 1 when any check fails.
 *
 *   bun run release:preflight [--version 0.1.0-alpha.16] [--offline] [--no-fetch]
 *   bun run release:preflight --confirm-brand   # after the owner updated avatar and preview
 *
 * The checklist that uses it: .agents/skills/postdot-release/SKILL.md
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import {
    CHANGESET_DIRECTORY,
    formatTable,
    MIGRATIONS_DIRECTORY,
    runChecks,
    type ExpectedMetadata,
    type ReleaseContext,
    type RemoteState,
} from './release/checks'
import {
    latestPublishedRelease,
    PACKAGE_MANIFESTS as PACKAGES,
    parseReleaseSections,
    RELEASES_FILE,
    resolveRuleFiles,
} from './release/pins'

const ROOT = resolve(import.meta.dir, '..')
const METADATA_FILE = '.github/release-metadata.json'
const REPOSITORY = 'postdot/postdot'

const { values: options } = parseArgs({
    options: {
        version: { type: 'string' },
        offline: { type: 'boolean', default: false },
        'no-fetch': { type: 'boolean', default: false },
        'confirm-brand': { type: 'boolean', default: false },
    },
})

if (
    options.version !== undefined &&
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:alpha|beta|rc)\.(0|[1-9]\d*))?$/.test(
        options.version
    )
) {
    console.error('Use a release version such as 0.1.0-alpha.16 or 0.1.0.')
    process.exit(2)
}

function run(command: string, args: string[]): { ok: boolean; stdout: string } {
    const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', timeout: 30_000 })
    return { ok: result.status === 0, stdout: result.stdout?.trim() ?? '' }
}

function git(...args: string[]): { ok: boolean; stdout: string } {
    return run('git', args)
}

function readFile(file: string): string | undefined {
    const path = resolve(ROOT, file)
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined
}

function json<T>(command: string, args: string[]): T | undefined {
    const result = run(command, args)
    if (!result.ok || !result.stdout) return undefined
    try {
        return JSON.parse(result.stdout) as T
    } catch {
        return undefined
    }
}

function brandHash(assets: string[]): string {
    const hash = createHash('sha256')
    for (const asset of assets) hash.update(`${asset}\0${readFile(asset) ?? ''}\0`)
    return hash.digest('hex')
}

/** Reads the `bun outdated -r` table; the command has no machine-readable output. */
function outdatedPackages(
    output: string
): { name: string; current: string; update: string; latest: string }[] {
    const rows: { name: string; current: string; update: string; latest: string }[] = []
    for (const line of output.split('\n')) {
        const cells = line
            .replace(/^\s*\|/, '')
            .replace(/\|\s*$/, '')
            .split('|')
            .map(cell => cell.trim())
        if (cells.length < 4) continue
        const [name, current, update, latest] = cells
        if (!name || !current || !update || !latest) continue
        if (name === 'Package' || name.startsWith('--')) continue
        rows.push({ name: name.replace(/\s+\(dev\)$/, ''), current, update, latest })
    }
    return rows
}

const metadata = JSON.parse(readFile(METADATA_FILE) ?? '{}') as ExpectedMetadata

if (options['confirm-brand']) {
    metadata.brand.confirmedHash = brandHash(metadata.brand.assets)
    writeFileSync(resolve(ROOT, METADATA_FILE), `${JSON.stringify(metadata, null, 4)}\n`)
    console.log(`Recorded the confirmed brand in ${METADATA_FILE}; commit it with the release.`)
    process.exit(0)
}

if (!options['no-fetch'] && !options.offline) {
    if (
        !git('fetch', '--quiet', '--tags', 'origin', '+refs/heads/main:refs/remotes/origin/main').ok
    ) {
        console.error('Could not fetch origin; rerun with --no-fetch to use local refs.')
        process.exit(2)
    }
}

const baseline = git('show', `origin/main:${RELEASES_FILE}`)
if (!baseline.ok) {
    console.error(
        'Cannot read the previous release from origin/main. Fetch main before running preflight.'
    )
    process.exit(2)
}
const previous = latestPublishedRelease(baseline.stdout)
const previousTag = `v${previous.version}`
const tagExists = git('rev-parse', '--quiet', '--verify', `refs/tags/${previousTag}`).ok
const diffBase = tagExists ? previousTag : 'origin/main'
const lines = (output: string) => output.split('\n').filter(Boolean)

const migrationFiles = readdirSync(resolve(ROOT, MIGRATIONS_DIRECTORY))
    .filter(name => name.endsWith('.sql'))
    .map(name => `${MIGRATIONS_DIRECTORY}${name}`)
const added = lines(git('diff', '--no-renames', '--name-only', '--diff-filter=A', diffBase).stdout)
const untracked = lines(git('ls-files', '--others', '--exclude-standard').stdout)
// Changesets archives consumed alpha entries under pre/. Count only entries
// introduced since the previous release, even when versioning moves their files.
const previousChangesets = new Set(
    lines(git('ls-tree', '-r', '--name-only', diffBase, '--', CHANGESET_DIRECTORY).stdout).map(
        file => basename(file)
    )
)
// Outside prerelease mode, versioning deletes consumed changesets, so read them from history.
const committedChangesets = lines(
    git(
        'log',
        '--no-renames',
        '--diff-filter=A',
        '--name-only',
        '--format=',
        `${diffBase}..HEAD`,
        '--',
        CHANGESET_DIRECTORY
    ).stdout
)
const allAdded = [...new Set([...added, ...untracked, ...committedChangesets])].filter(
    file => !file.startsWith(CHANGESET_DIRECTORY) || !previousChangesets.has(basename(file))
)

function remoteState(): RemoteState | undefined {
    if (options.offline) return undefined
    const repository = json<{ description: string; homepage: string; topics: string[] }>('gh', [
        'api',
        `repos/${REPOSITORY}`,
    ])
    const organization = json<{ description: string; blog: string }>('gh', ['api', 'orgs/postdot'])
    const distTags: Record<string, Record<string, string>> = {}
    const publishedVersions: Record<string, string[]> = {}
    for (const entry of PACKAGES) {
        const tags = json<Record<string, string>>('npm', [
            'view',
            entry.name,
            'dist-tags',
            '--json',
        ])
        if (tags) distTags[entry.name] = tags
        const versions = json<string[] | string>('npm', ['view', entry.name, 'versions', '--json'])
        if (versions)
            publishedVersions[entry.name] = Array.isArray(versions) ? versions : [versions]
    }
    const bunLatest = run('npm', ['view', 'bun@latest', 'version'])
    const outdated = run('bun', ['outdated', '-r'])
    const head = git('rev-parse', 'HEAD').stdout
    const branch = git('branch', '--show-current').stdout
    const runs = json<
        {
            databaseId: number
            status: string
            headBranch: string
            event: string
            conclusion: string
        }[]
    >('gh', [
        'run',
        'list',
        '--repo',
        REPOSITORY,
        '--workflow',
        'ci.yml',
        '--commit',
        head,
        '--json',
        'databaseId,status,headBranch,event,conclusion',
    ])
    const completed = runs?.find(
        entry =>
            entry.status === 'completed' &&
            entry.conclusion === 'success' &&
            (options.version
                ? entry.headBranch === `release/${options.version}` &&
                  entry.event === 'pull_request'
                : entry.headBranch === branch)
    )
    const jobs = completed
        ? json<{ jobs: { name: string; conclusion: string }[] }>('gh', [
              'run',
              'view',
              String(completed.databaseId),
              '--repo',
              REPOSITORY,
              '--json',
              'jobs',
          ])
        : undefined
    return {
        repository: repository && {
            description: repository.description ?? '',
            homepage: repository.homepage ?? '',
            topics: repository.topics ?? [],
        },
        organization: organization && {
            description: organization.description ?? '',
            blog: organization.blog ?? '',
        },
        distTags: Object.keys(distTags).length > 0 ? distTags : undefined,
        publishedVersions:
            Object.keys(publishedVersions).length > 0 ? publishedVersions : undefined,
        ciJobs: jobs && Object.fromEntries(jobs.jobs.map(job => [job.name, job.conclusion])),
        dependencies:
            bunLatest.ok && bunLatest.stdout && outdated.ok
                ? {
                      bunLatest: bunLatest.stdout,
                      outdated: outdatedPackages(outdated.stdout),
                  }
                : undefined,
    }
}

const publishedSections = parseReleaseSections(baseline.stdout).filter(
    section => section.digest !== null
)
const previousOnMain =
    tagExists &&
    (git('merge-base', '--is-ancestor', previousTag, 'origin/main').ok ||
        // A surgical hotfix tag (SKILL.md §6) stays on its hotfix branch and is anchored
        // on an earlier published release tag that is on origin/main.
        publishedSections.slice(1).some(ancestor => {
            const ancestorTag = `v${ancestor.version}`
            return (
                git('rev-parse', '--quiet', '--verify', `refs/tags/${ancestorTag}`).ok &&
                git('merge-base', '--is-ancestor', ancestorTag, previousTag).ok &&
                git('merge-base', '--is-ancestor', ancestorTag, 'origin/main').ok
            )
        }))

const context: ReleaseContext = {
    target: options.version,
    previous,
    containsMain: git('merge-base', '--is-ancestor', 'origin/main', 'HEAD').ok,
    previousTag: {
        exists: tagExists,
        onMain: previousOnMain,
    },
    targetTagExists:
        options.version !== undefined &&
        git('rev-parse', '--quiet', '--verify', `refs/tags/v${options.version}`).ok,
    changed: [...new Set([...lines(git('diff', '--name-only', diffBase).stdout), ...untracked])],
    added: allAdded,
    readFile,
    listFiles: pattern => resolveRuleFiles(pattern, ROOT),
    packages: PACKAGES.map(entry => {
        const atTag = tagExists ? git('show', `${previousTag}:${entry.manifest}`) : undefined
        const onMain = git('show', `origin/main:${entry.manifest}`)
        const parse = (text: string | undefined) =>
            text ? ((JSON.parse(text) as { version?: string }).version ?? null) : null
        return {
            name: entry.name,
            previous: atTag?.ok ? parse(atTag.stdout) : null,
            onMain: onMain.ok ? parse(onMain.stdout) : null,
            current: parse(readFile(entry.manifest)) ?? '',
        }
    }),
    pendingChangesets: readdirSync(resolve(ROOT, CHANGESET_DIRECTORY))
        .filter(name => name.endsWith('.md') && name !== 'README.md')
        .map(name => `${CHANGESET_DIRECTORY}${name}`),
    metadata,
    brandHash: brandHash(metadata.brand.assets),
    remote: remoteState(),
}

const contents = (files: string[]) => files.map(name => ({ name, content: readFile(name) ?? '' }))
const results = runChecks(context, {
    all: migrationFiles,
    contents: contents(migrationFiles),
    added: contents(allAdded.filter(file => migrationFiles.includes(file))),
})

console.log(`Release preflight: ${options.version ?? 'next release'} after ${previous.version}\n`)
if (!options.offline && git('status', '--porcelain').stdout) {
    results.push({
        id: 'git.worktree',
        status: 'fail',
        detail: 'commit local changes so preflight and CI check the same source',
    })
}
console.log(formatTable(results))
const failed = results.filter(result => result.status === 'fail').length
const summary = failed
    ? `${failed} failing`
    : options.offline
      ? 'Local checks passed'
      : 'Checks passed'
console.log(`\n${summary}; manual items: .agents/skills/postdot-release/SKILL.md`)
process.exit(failed === 0 ? 0 : 1)
