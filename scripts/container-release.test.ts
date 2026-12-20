import { expect, it } from 'bun:test'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const workflow = Bun.YAML.parse(
    await Bun.file(new URL('../.github/workflows/container-release.yml', import.meta.url)).text()
) as {
    jobs: {
        preflight: { steps: { name?: string; run?: string; with?: { script?: string } }[] }
        publish: {
            permissions: { contents: string; packages: string; 'pull-requests': string }
            strategy: {
                'fail-fast': boolean
                matrix: { include: { arch: string; platform: string; runner: string }[] }
            }
            steps: {
                name: string
                if?: string
                uses?: string
                run?: string
                with?: {
                    script?: string
                    platforms?: string
                    push_by_digest?: string
                    tags?: string
                }
            }[]
        }
        'merge-and-release': {
            needs: string[]
            permissions: { contents: string; packages: string; 'pull-requests': string }
            steps: { name: string; if?: string; run?: string; with?: { script?: string } }[]
        }
    }
}
const script = workflow.jobs.preflight.steps.find(step => step.with?.script)?.with?.script
if (!script) throw new Error('Release preflight script not found')
const preflight = new (Object.getPrototypeOf(async () => {}).constructor)(
    'core',
    'context',
    'github',
    'process',
    script
) as (...args: unknown[]) => Promise<void>

async function evaluate(
    options: {
        tag?: string
        previous?: string
        acknowledged?: string
        ci?: boolean
        existing?: boolean
        event?: 'push' | 'pull_request'
        branch?: string
        admin?: boolean
        upgrade?: string
        ciPull?: number
        reviewSha?: string
        gitTagExists?: boolean
        pull?: { state?: string; head?: string; base?: string; repo?: string }
    } = {}
) {
    const failures: string[] = []
    const notices: string[] = []
    const outputs: Record<string, string> = {}
    const sha = 'a'.repeat(40)
    const tag = options.tag ?? '0.1.0-alpha.2'
    const pull = options.pull && {
        number: 42,
        state: options.pull.state ?? 'open',
        base: { ref: options.pull.base ?? 'main' },
        head: {
            ref: options.pull.head ?? `release/${tag}`,
            sha,
            repo: { full_name: options.pull.repo ?? 'postdot/postdot' },
        },
    }
    await preflight(
        {
            setFailed: (value: string) => failures.push(value),
            notice: (value: string) => notices.push(value),
            setOutput: (name: string, value: string) => (outputs[name] = value),
        },
        {
            ref: 'refs/heads/main',
            actor: 'dispatcher',
            repo: { owner: 'postdot', repo: 'postdot' },
        },
        {
            rest: {
                actions: { listJobsForWorkflowRun: 'jobs' },
                pulls: { listReviews: 'reviews' },
                repos: {
                    getCollaboratorPermissionLevel: async ({ username }: { username: string }) => ({
                        data: {
                            permission:
                                username === 'reviewer' || options.admin !== false
                                    ? 'admin'
                                    : 'write',
                        },
                    }),
                },
                git: {
                    getRef: async () => {
                        if (!options.gitTagExists) throw Object.assign(new Error(), { status: 404 })
                        return {}
                    },
                },
            },
            paginate: async (route: string) =>
                route === 'jobs'
                    ? [
                          { name: 'Verify', conclusion: 'success' },
                          {
                              name: 'Upgrade from the previous release',
                              conclusion: options.upgrade ?? 'success',
                          },
                      ]
                    : route === 'reviews'
                      ? options.reviewSha
                          ? [
                                {
                                    user: { type: 'User', login: 'reviewer' },
                                    state: 'APPROVED',
                                    commit_id: options.reviewSha,
                                },
                            ]
                          : []
                      : route.includes('/actions/')
                        ? [
                              {
                                  id: 1,
                                  head_sha: sha,
                                  head_branch:
                                      options.branch ??
                                      (options.event === 'pull_request'
                                          ? `release/${tag}`
                                          : 'main'),
                                  head_repository: { full_name: 'postdot/postdot' },
                                  pull_requests: [{ number: options.ciPull ?? 42 }],
                                  event: options.event ?? 'push',
                                  status: 'completed',
                                  conclusion: options.ci === false ? 'failure' : 'success',
                              },
                          ]
                        : route.includes('/pulls')
                          ? pull
                              ? [pull]
                              : []
                          : options.existing
                            ? [
                                  {
                                      metadata: {
                                          container: { tags: [options.tag ?? '0.1.0-alpha.2'] },
                                      },
                                  },
                              ]
                            : [],
        },
        {
            env: {
                SOURCE_SHA: sha,
                IMAGE_TAG: options.tag ?? '0.1.0-alpha.2',
                PREVIOUS_IMAGE:
                    options.previous ?? `ghcr.io/postdot/postdot@sha256:${'b'.repeat(64)}`,
                PUBLIC_VISIBILITY_ACKNOWLEDGED: options.acknowledged ?? 'true',
            },
        }
    )
    return { failures, notices, outputs }
}

it('accepts explicitly authorized version tags with successful source CI and an unused tag', async () => {
    for (const tag of ['0.1.0-alpha.2', '0.1.0-beta.1', '0.1.0-rc.1', '0.1.0']) {
        const result = await evaluate({ tag })
        expect(result.failures).toEqual([])
        expect(result.notices).toHaveLength(1)
    }
})

it('refuses aliases, mutable previous-image tags, missing acknowledgement, failed CI and existing tags', async () => {
    for (const options of [
        { tag: 'latest' },
        { tag: '0.01.0' },
        { tag: 'alpha' },
        { previous: 'ghcr.io/postdot/postdot:0.1.0-alpha.1' },
        { acknowledged: 'false' },
        { ci: false },
        { existing: true },
    ]) {
        const result = await evaluate(options)
        expect(result.failures).toHaveLength(1)
        expect(result.notices).toEqual([])
    }
})

it('accepts the CI-tested head of the open release pull request for that version', async () => {
    const result = await evaluate({ event: 'pull_request', pull: {} })
    expect(result.failures).toEqual([])
    expect(result.outputs.origin).toBe('release')
    expect((await evaluate()).outputs.origin).toBe('main')
})

it('refuses pull request heads that are not the open release pull request of that version', async () => {
    for (const pull of [
        undefined,
        { state: 'closed' },
        { head: 'feature/x' },
        { head: 'release/0.1.0-alpha.3' },
        { base: 'develop' },
        { repo: 'someone/postdot' },
    ]) {
        const result = await evaluate({ event: 'pull_request', pull })
        expect(result.failures).toHaveLength(1)
        expect(result.outputs.origin).toBeUndefined()
    }
})

it('rejects a release with approval or CI from a different head or PR', async () => {
    const release = { event: 'pull_request', pull: {} } as const
    for (const options of [
        { admin: false },
        { admin: false, reviewSha: 'b'.repeat(40) },
        { branch: 'another-branch' },
        { ciPull: 43 },
        { upgrade: 'skipped' },
    ]) {
        expect((await evaluate({ ...release, ...options })).failures).toHaveLength(1)
    }
    expect(
        (await evaluate({ ...release, admin: false, reviewSha: 'a'.repeat(40) })).failures
    ).toEqual([])
    expect((await evaluate({ branch: 'validation/main' })).failures).toHaveLength(1)
    await expect(evaluate({ gitTagExists: true })).rejects.toThrow('already exists')
})

const releaseStep = workflow.jobs['merge-and-release'].steps.find(
    step => step.name === 'Publish the matching GitHub Release'
)
if (!releaseStep?.with?.script) throw new Error('GitHub Release step not found')
const publishRelease = new (Object.getPrototypeOf(async () => {}).constructor)(
    'context',
    'github',
    'process',
    releaseStep.with.script
) as (...args: unknown[]) => Promise<void>

it('tags the accepted source and marks preview images as prereleases', async () => {
    const created: Record<string, unknown>[] = []
    await publishRelease(
        { repo: { owner: 'postdot', repo: 'postdot' }, runId: 42 },
        {
            rest: {
                repos: {
                    createRelease: async (release: Record<string, unknown>) =>
                        created.push(release),
                },
            },
        },
        {
            env: {
                IMAGE_TAG: '0.1.0-alpha.8',
                SOURCE_SHA: 'a'.repeat(40),
                IMAGE_DIGEST: `sha256:${'b'.repeat(64)}`,
                RELEASE_NOTES: 'New publishing tools.',
                PREVIOUS_IMAGE: 'previous-image',
            },
        }
    )
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({
        tag_name: 'v0.1.0-alpha.8',
        target_commitish: 'a'.repeat(40),
        prerelease: true,
        make_latest: 'false',
    })
    expect(created[0]?.body).toContain(`ghcr.io/postdot/postdot@sha256:${'b'.repeat(64)}`)
    expect(created[0]?.body).toContain('/actions/runs/42')
    expect(workflow.jobs['merge-and-release'].permissions.contents).toBe('write')
    expect(workflow.jobs['merge-and-release'].permissions['pull-requests']).toBe('read')
    expect(workflow.jobs.publish.permissions.contents).toBe('read')
    expect(workflow.jobs.publish.permissions['pull-requests']).toBe('read')
    expect(releaseStep.if).toContain("steps.anonymous_pull.outcome == 'success'")
})

it('refuses to create a release without an immutable image digest', async () => {
    let writes = 0
    await expect(
        publishRelease(
            { repo: { owner: 'postdot', repo: 'postdot' }, runId: 42 },
            {
                rest: {
                    repos: {
                        createRelease: async () => {
                            writes++
                        },
                    },
                },
            },
            {
                env: {
                    IMAGE_TAG: '0.1.0',
                    SOURCE_SHA: 'a'.repeat(40),
                    IMAGE_DIGEST: '',
                    RELEASE_NOTES: 'Changes.',
                },
            }
        )
    ).rejects.toThrow('verified image digest')
    expect(writes).toBe(0)
})

it('marks stable image releases as latest', async () => {
    const created: Record<string, unknown>[] = []
    await publishRelease(
        { repo: { owner: 'postdot', repo: 'postdot' }, runId: 42 },
        {
            rest: {
                repos: {
                    createRelease: async (release: Record<string, unknown>) =>
                        created.push(release),
                },
            },
        },
        {
            env: {
                IMAGE_TAG: '0.1.0',
                SOURCE_SHA: 'a'.repeat(40),
                IMAGE_DIGEST: `sha256:${'b'.repeat(64)}`,
                RELEASE_NOTES: 'Stable release.',
                PREVIOUS_IMAGE: 'previous-image',
            },
        }
    )
    expect(created[0]).toMatchObject({ tag_name: 'v0.1.0', prerelease: false, make_latest: 'true' })
})

it('prepares Studio before release creation and attaches files with usable checksums', async () => {
    expect(
        workflow.jobs.preflight.steps.find(
            step => step.name === 'Require the tested commit to be on main or to contain it'
        )?.run
    ).toContain('git cat-file -e "${SOURCE_SHA}:scripts/studio-archive.ts"')
    const steps = workflow.jobs['merge-and-release'].steps
    const packaged = steps.findIndex(
        step => step.name === 'Package Studio from the immutable published image'
    )
    const published = steps.findIndex(step => step.name === 'Publish the matching GitHub Release')
    const attached = steps.findIndex(
        step => step.name === 'Attach release-matched installation and Studio files'
    )
    expect(packaged).toBeGreaterThan(-1)
    expect(packaged).toBeLessThan(published)
    expect(attached).toBeGreaterThan(published)
    for (const index of [packaged, attached]) {
        expect(steps[index]!.if).toContain("steps.anonymous_pull.outcome == 'success'")
        expect(steps[index]!.if).toContain("steps.manifest.outcome == 'success'")
    }
    const directory = await mkdtemp(join(tmpdir(), 'postdot-release-attachments-'))
    try {
        const output = join(directory, 'dist/studio-releases')
        const bin = join(directory, 'bin')
        await mkdir(output, { recursive: true })
        await mkdir(bin)
        await writeFile(join(directory, 'compose.yaml'), 'services: {}\n')
        await writeFile(join(directory, 'compose.env.example'), 'POSTDOT_WEB_ENABLED=true\n')
        await writeFile(join(output, 'postdot-studio-0.1.0-alpha.8.tar.gz'), 'archive bytes')
        const recorded = join(directory, 'uploaded.txt')
        await writeFile(
            join(bin, 'gh'),
            '#!/bin/sh\nprintf "%s\\n" "$@" > "$POSTDOT_TEST_UPLOAD_ARGUMENTS"\n'
        )
        await chmod(join(bin, 'gh'), 0o700)
        const run = Bun.spawn(['bash', '-e', '-c', steps[attached]!.run!], {
            cwd: directory,
            env: {
                ...process.env,
                PATH: `${bin}:${process.env.PATH}`,
                IMAGE_TAG: '0.1.0-alpha.8',
                GITHUB_REPOSITORY: 'postdot/postdot',
                GH_TOKEN: 'test-no-network',
                POSTDOT_TEST_UPLOAD_ARGUMENTS: recorded,
            },
            stdout: 'pipe',
            stderr: 'pipe',
        })
        expect(await run.exited).toBe(0)
        const checked = Bun.spawn(['sha256sum', '--check', 'SHA256SUMS'], {
            cwd: output,
            stdout: 'pipe',
            stderr: 'pipe',
        })
        expect(await checked.exited).toBe(0)
        expect((await readFile(recorded, 'utf8')).trim().split('\n')).toEqual([
            'release',
            'upload',
            'v0.1.0-alpha.8',
            'compose.yaml',
            'compose.env.example',
            'postdot-studio-0.1.0-alpha.8.tar.gz',
            'SHA256SUMS',
            '--repo',
            'postdot/postdot',
        ])
    } finally {
        await rm(directory, { recursive: true, force: true })
    }
})

it('publishes edge and immutable edge-<short-sha> on main pushes via the shared build action without latest', async () => {
    const edgeText = await Bun.file(
        new URL('../.github/workflows/container-edge.yml', import.meta.url)
    ).text()
    const edgeWorkflow = Bun.YAML.parse(edgeText) as {
        on: { push?: { branches?: string[] } }
        jobs: {
            'publish-edge': {
                steps: { name?: string; uses?: string; with?: { tags?: string } }[]
            }
        }
    }
    expect(edgeWorkflow.on.push?.branches).toEqual(['main'])
    const edgeBuild = edgeWorkflow.jobs['publish-edge'].steps.find(
        step => step.uses === './.github/actions/publish-container-image'
    )
    expect(edgeBuild).toBeDefined()
    expect(edgeBuild?.with?.tags).toContain('ghcr.io/postdot/postdot:edge')
    expect(edgeBuild?.with?.tags).toContain(
        'ghcr.io/postdot/postdot:${{ steps.meta.outputs.image_version }}'
    )
    expect(edgeText).not.toContain(':latest')
    expect(edgeText).not.toContain('container-candidate.yml')

    const releaseBuild = workflow.jobs.publish.steps.find(
        step => (step as { uses?: string }).uses === './.github/actions/publish-container-image'
    )
    expect(releaseBuild).toBeDefined()

    const actionText = await Bun.file(
        new URL('../.github/actions/publish-container-image/action.yml', import.meta.url)
    ).text()
    expect(actionText).toContain('linux/amd64,linux/arm64')
    expect(actionText).not.toContain(':latest')
})

it('builds each platform natively by digest and merges them only in the release job', async () => {
    expect(workflow.jobs.publish.strategy['fail-fast']).toBe(false)
    expect(workflow.jobs.publish.strategy.matrix.include).toEqual([
        { arch: 'amd64', platform: 'linux/amd64', runner: 'ubuntu-24.04' },
        { arch: 'arm64', platform: 'linux/arm64', runner: 'ubuntu-24.04-arm' },
    ])
    const build = workflow.jobs.publish.steps.find(
        step => step.uses === './.github/actions/publish-container-image'
    )
    expect(build?.with?.platforms).toBe('${{ matrix.platform }}')
    expect(build?.with?.push_by_digest).toBe('true')
    expect(build?.with?.tags).toBeUndefined()
    expect(
        workflow.jobs.publish.steps.some(step => step.uses?.startsWith('actions/upload-artifact@'))
    ).toBe(true)
    expect(
        workflow.jobs.publish.steps.some(
            step =>
                step.name === 'Check that main and the release head stayed fixed during acceptance'
        )
    ).toBe(true)

    const merge = workflow.jobs['merge-and-release']
    expect(merge.needs).toEqual(['preflight', 'accept', 'publish'])
    const create = merge.steps.find(
        step => step.name === 'Create and push the multi-platform manifest'
    )
    expect(create?.run).toContain('docker buildx imagetools create -t')
    expect(create?.run).toContain('ghcr.io/postdot/postdot@${AMD64_DIGEST}')
    expect(create?.run).toContain('ghcr.io/postdot/postdot@${ARM64_DIGEST}')
    const manifest = merge.steps.find(
        step => step.name === 'Verify both platforms in the published manifest'
    )
    expect(manifest?.run).toContain('architecture == "amd64"')
    expect(manifest?.run).toContain('architecture == "arm64"')
    for (const name of [
        'Check that main and the release head stayed fixed during acceptance',
        'Verify anonymous GHCR access',
        'Record the image publication',
    ]) {
        expect(merge.steps.some(step => step.name === name)).toBe(true)
    }

    const workflowText = await Bun.file(
        new URL('../.github/workflows/container-release.yml', import.meta.url)
    ).text()
    expect(workflowText).not.toContain('setup-qemu')

    const actionText = await Bun.file(
        new URL('../.github/actions/publish-container-image/action.yml', import.meta.url)
    ).text()
    expect(actionText).toContain('push-by-digest=true')
    expect(actionText).toContain("inputs.push_by_digest != 'true'")
    expect(actionText).toContain("inputs.push_by_digest == 'true'")
})
