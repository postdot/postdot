import { expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import {
    checkedPlan,
    packageDirectories,
    waitForPublishedReleases,
} from '../scripts/release-files.mjs'

const require = createRequire(import.meta.url)
const { isReleaseVersion, verifyIdentity, verifyPackage } = require('../scripts/verify-release.cjs')
const root = resolve(import.meta.dir, '../..')
const node = process.env.POSTDOT_CLI_NODE ?? Bun.which('node') ?? process.execPath
const identity = {
    GITHUB_ACTIONS: 'true',
    GITHUB_REPOSITORY: 'postdot/postdot',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_WORKFLOW_REF: 'postdot/postdot/.github/workflows/npm-publish.yml@refs/heads/main',
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://example.test/oidc',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'fixture-only',
    GITHUB_EVENT_NAME: 'push',
    POSTDOT_NPM_RELEASE_MODE: 'release',
}

test('routine publication requires the existing main-workflow identity and refuses token fallback', () => {
    for (const directory of packageDirectories.values())
        expect(verifyPackage(directory, identity).publishConfig.tag).toBe('latest')
    for (const change of [
        { GITHUB_ACTIONS: 'false' },
        { GITHUB_REPOSITORY: 'other/repository' },
        { GITHUB_REF: 'refs/heads/topic' },
        { GITHUB_WORKFLOW_REF: 'postdot/postdot/.github/workflows/other.yml@refs/heads/main' },
        { ACTIONS_ID_TOKEN_REQUEST_TOKEN: '' },
    ])
        expect(() => verifyIdentity({ ...identity, ...change })).toThrow()
    for (const change of [
        { NODE_AUTH_TOKEN: 'fixture-only' },
        { NPM_TOKEN: 'fixture-only' },
        { POSTDOT_NPM_RELEASE_MODE: 'unknown' },
    ])
        expect(() =>
            verifyPackage(packageDirectories.get('@postdot/cli'), { ...identity, ...change })
        ).toThrow()
})

test('only exact stable versions are released', () => {
    for (const version of ['0.1.0', '0.2.0', '1.0.0', '0.10.12'])
        expect(isReleaseVersion(version)).toBe(true)
    for (const version of [
        '0.1.0-alpha.12',
        '0.2.0-rc.1',
        '0.2.0+build.1',
        '^0.2.0',
        '~0.2.0',
        '0.2.x',
        '01.2.0',
        'latest',
        'v0.2.0',
        '0.2',
        '',
        undefined,
    ])
        expect(isReleaseVersion(version)).toBe(false)
})

test('first staging is an explicit CLI-only manual dispatch, never an n8n token fallback', () => {
    const initial = {
        ...identity,
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        POSTDOT_NPM_RELEASE_MODE: 'bootstrap-cli',
        NODE_AUTH_TOKEN: 'fixture-only',
    }
    expect(verifyPackage(packageDirectories.get('@postdot/cli'), initial).name).toBe('@postdot/cli')
    expect(() =>
        verifyPackage(packageDirectories.get('@postdot/n8n-nodes-postdot'), initial)
    ).toThrow()
    expect(() =>
        verifyPackage(packageDirectories.get('@postdot/cli'), {
            ...initial,
            GITHUB_EVENT_NAME: 'push',
        })
    ).toThrow()
    expect(() =>
        verifyPackage(packageDirectories.get('@postdot/cli'), { ...initial, NODE_AUTH_TOKEN: '' })
    ).toThrow()
})

test('packed plans reject altered archives, wrong release tags and paths outside the artifact directory', () => {
    const directory = mkdtempSync(join(tmpdir(), 'postdot-release-plan-'))
    try {
        const source = join(directory, 'source/package')
        mkdirSync(source, { recursive: true })
        const metadata = JSON.parse(
            readFileSync(join(root, 'integrations/cli/package.json'), 'utf8')
        )
        writeFileSync(join(source, 'package.json'), JSON.stringify(metadata))
        const archive = join(directory, 'cli.tgz')
        execFileSync('tar', ['-czf', archive, '-C', dirname(source), 'package'])
        const release = {
            kind: 'publish',
            name: metadata.name,
            version: metadata.version,
            access: 'public',
            tag: 'latest',
            tarball: {
                path: 'cli.tgz',
                integrity: `sha256-${createHash('sha256').update(readFileSync(archive)).digest('base64')}`,
            },
        }
        const file = join(directory, 'publish-plan.json')
        const write = (entry: unknown) =>
            writeFileSync(file, JSON.stringify({ version: 1, plan: [[entry]] }))
        write(release)
        expect(checkedPlan(file, { packed: true, artifactRoot: directory }).plan[0][0].tag).toBe(
            'latest'
        )
        write({ ...release, tag: 'alpha' })
        expect(() => checkedPlan(file, { packed: true, artifactRoot: directory })).toThrow(
            'canonical manifest'
        )
        write({ ...release, tarball: { ...release.tarball, path: '../cli.tgz' } })
        expect(() => checkedPlan(file, { packed: true, artifactRoot: directory })).toThrow(
            'escapes'
        )
        write(release)
        writeFileSync(archive, 'altered')
        expect(() => checkedPlan(file, { packed: true, artifactRoot: directory })).toThrow(
            'integrity'
        )
    } finally {
        rmSync(directory, { recursive: true, force: true })
    }
})

for (const packageName of ['@postdot/cli', '@postdot/n8n-nodes-postdot']) {
    test(`one Changesets workspace versions ${packageName} independently`, async () => {
        const directory = mkdtempSync(join(tmpdir(), 'postdot-release-version-'))
        try {
            const save = (name: string, value: unknown) => {
                const file = join(directory, name)
                mkdirSync(dirname(file), { recursive: true })
                writeFileSync(
                    file,
                    typeof value === 'string' ? value : JSON.stringify(value, null, 2)
                )
            }
            save('package.json', {
                name: 'release-fixture',
                private: true,
                workspaces: ['cli', 'n8n'],
            })
            save('package-lock.json', { lockfileVersion: 3, packages: {} })
            for (const [name, path] of packageDirectories) {
                const pkg = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'))
                pkg.version = name === '@postdot/cli' ? '0.1.0' : '0.1.2'
                save(`${name === '@postdot/cli' ? 'cli' : 'n8n'}/package.json`, pkg)
            }
            save('.changeset/config.json', {
                access: 'public',
                baseBranch: 'main',
                format: false,
                changelog: join(
                    root,
                    'integrations/node_modules/@changesets/cli/dist/changelog.mjs'
                ),
            })
            save(
                '.changeset/new-package.md',
                `---\n"${packageName}": patch\n---\n\nRelease package independently.\n`
            )
            execFileSync('git', ['init', '--initial-branch=main', '--quiet'], { cwd: directory })
            execFileSync('git', ['add', '.'], { cwd: directory })
            execFileSync(
                'git',
                [
                    '-c',
                    'user.name=Release fixture',
                    '-c',
                    'user.email=release@example.test',
                    'commit',
                    '--quiet',
                    '-m',
                    'feat: prepare release fixture',
                ],
                { cwd: directory }
            )
            const process = Bun.spawn(
                [node, join(root, 'integrations/node_modules/@changesets/cli/bin.js'), 'version'],
                { cwd: directory, stdout: 'pipe', stderr: 'pipe' }
            )
            const [stdout, stderr, status] = await Promise.all([
                new Response(process.stdout).text(),
                new Response(process.stderr).text(),
                process.exited,
            ])
            expect(status, `${stdout}\n${stderr}`).toBe(0)
            expect(
                JSON.parse(readFileSync(join(directory, 'cli/package.json'), 'utf8')).version
            ).toBe(packageName === '@postdot/cli' ? '0.1.1' : '0.1.0')
            expect(
                JSON.parse(readFileSync(join(directory, 'n8n/package.json'), 'utf8')).version
            ).toBe(packageName === '@postdot/n8n-nodes-postdot' ? '0.1.3' : '0.1.2')
        } finally {
            rmSync(directory, { recursive: true, force: true })
        }
    })
}

test('release visibility tolerates registry errors and versions that appear late', async () => {
    const release = { name: '@postdot/cli', version: '0.1.0' }
    const responses = [
        new Error('npm unavailable'),
        { versions: {} },
        { versions: { [release.version]: {} } },
    ]
    await waitForPublishedReleases(
        [release],
        async () => {
            const response = responses.shift()
            if (response instanceof Error) throw response
            return response
        },
        [0, 0]
    )
})

test('release visibility fails with the package and version when the registry never confirms it', async () => {
    const release = { name: '@postdot/cli', version: '0.1.0' }
    await expect(waitForPublishedReleases([release], async () => null, [0])).rejects.toThrow(
        '@postdot/cli@0.1.0'
    )
})
