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
import { resolve } from 'node:path'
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
import { latestPublishedRelease, RELEASES_FILE, resolveRuleFiles } from './release/pins'

const ROOT = resolve(import.meta.dir, '..')
const METADATA_FILE = '.github/release-metadata.json'
const REPOSITORY = 'postdot/postdot'
const PACKAGES = [
    { name: '@postdot/cli', manifest: 'integrations/cli/package.json' },
    { name: '@postdot/n8n-nodes-postdot', manifest: 'integrations/n8n/package.json' },
]

const { values: options } = parseArgs({
    options: {
        version: { type: 'string' },
        offline: { type: 'boolean', default: false },
        'no-fetch': { type: 'boolean', default: false },
        'confirm-brand': { type: 'boolean', default: false },
    },
})

function run(command: string, args: string[]): { ok: boolean; stdout: string } {
    const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8' })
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

const metadata = JSON.parse(readFile(METADATA_FILE) ?? '{}') as ExpectedMetadata

if (options['confirm-brand']) {
    metadata.brand.confirmedHash = brandHash(metadata.brand.assets)
    writeFileSync(resolve(ROOT, METADATA_FILE), `${JSON.stringify(metadata, null, 4)}\n`)
    console.log(`Recorded the confirmed brand in ${METADATA_FILE}; commit it with the release.`)
    process.exit(0)
}

if (!options['no-fetch'] && !options.offline) {
    if (!git('fetch', '--quiet', '--tags', 'origin', 'main').ok) {
        console.error('Could not fetch origin; rerun with --no-fetch to use local refs.')
        process.exit(2)
    }
}

const previous = latestPublishedRelease(readFile(RELEASES_FILE) ?? '')
const previousTag = `v${previous.version}`
const tagExists = git('rev-parse', '--quiet', '--verify', `refs/tags/${previousTag}`).ok
const diffBase = tagExists ? previousTag : 'origin/main'
const lines = (output: string) => output.split('\n').filter(Boolean)

const migrationFiles = readdirSync(resolve(ROOT, MIGRATIONS_DIRECTORY))
    .filter(name => name.endsWith('.sql'))
    .map(name => `${MIGRATIONS_DIRECTORY}${name}`)
const added = lines(git('diff', '--name-only', '--diff-filter=A', diffBase).stdout)
const untracked = lines(git('ls-files', '--others', '--exclude-standard').stdout)
const allAdded = [...new Set([...added, ...untracked])]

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
    const head = git('rev-parse', 'HEAD').stdout
    const runs = json<{ databaseId: number; status: string }[]>('gh', [
        'run',
        'list',
        '--repo',
        REPOSITORY,
        '--workflow',
        'ci.yml',
        '--commit',
        head,
        '--json',
        'databaseId,status',
    ])
    const completed = runs?.find(entry => entry.status === 'completed')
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
    }
}

const context: ReleaseContext = {
    target: options.version,
    previous,
    containsMain: git('merge-base', '--is-ancestor', 'origin/main', 'HEAD').ok,
    previousTag: {
        exists: tagExists,
        onMain: tagExists && git('merge-base', '--is-ancestor', previousTag, 'origin/main').ok,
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
        const parse = (text: string | undefined) =>
            text ? ((JSON.parse(text) as { version?: string }).version ?? null) : null
        return {
            name: entry.name,
            previous: atTag?.ok ? parse(atTag.stdout) : null,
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
console.log(formatTable(results))
const failed = results.filter(result => result.status === 'fail').length
console.log(
    `\n${failed === 0 ? 'Ready' : `${failed} failing`}; manual items: .agents/skills/postdot-release/SKILL.md`
)
process.exit(failed === 0 ? 0 : 1)
