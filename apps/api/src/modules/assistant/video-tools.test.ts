import { describe, expect, test } from 'bun:test'

import type { AssistantApprovalSnapshot } from '@postdot/core'
import { createMediaGenerationStore, type DatabaseHandle } from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'

import { AssistantToolError, captureApprovalSnapshot, type AssistantApi } from './assistant-tools'
import { classifyAutomationTool, createAutomationPolicyGuard } from './automation-policy-guard'
import {
    VideoSubmitError,
    createGoogleVideoAdapter,
    defaultVideoModelId,
    generateVideoToolName,
    generateVideoToolSpec,
    runGenerateVideoTool,
    type AssistantVideoAccess,
} from './video-tools'

/**
 * The spend-bearing tool's contract: Labs off, a missing approval, a viewer
 * role and bad parameters must each stop before any job exists, and a success
 * must queue exactly one unfenced job for the runner — the tool itself never
 * calls the provider. The job store is the real one.
 */

const projectId = 'project-vid'
const userId = 'ada'
const t0 = Date.UTC(2026, 5, 15, 12)
const snapshot: AssistantApprovalSnapshot = {
    project: { id: projectId, name: 'Project Vid', timeZone: 'UTC' },
    targets: [],
    summaryLines: ['Video prompt: a glass koi pond'],
}

function fakeApi(): AssistantApi {
    return {
        now: () => t0,
        async call(method, path) {
            if (method === 'GET' && path === '/api/projects')
                return {
                    status: 200,
                    body: {
                        projects: [{ id: projectId, name: 'Project Vid', timeZone: 'UTC' }],
                    },
                }
            throw new Error(`unexpected api call ${method} ${path}`)
        },
    }
}

interface Fixture {
    database: DatabaseHandle
    access: AssistantVideoAccess
    setEnabled: (value: boolean) => void
    setCanEdit: (value: boolean) => void
    setHasTarget: (value: boolean) => void
}

async function withFixture<T>(run: (fixture: Fixture) => Promise<T>): Promise<T> {
    const { database } = await openTestDatabase()
    try {
        await database.sql
            .statement('insert into "projects" ("id", "name", "workspace_id") values (?1, ?2, ?3)')
            .run(projectId, 'Project Vid', await seedTestWorkspace(database))
        await database.sql
            .statement(
                `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                 values (?, 'Ada', 'ada@postdot.local', 0, 1, 1)`
            )
            .run(userId)
        await database.sql
            .statement(
                'insert into "actors" ("id", "project_id", "kind", "subject_id", "display_name") values (?1, ?2, ?3, ?4, ?5)'
            )
            .run('actor-vid', projectId, 'human', userId, 'Ada')

        const jobs = createMediaGenerationStore(database, { now: () => t0 })
        const state = { enabled: true, canEdit: true, hasTarget: true }
        const access: AssistantVideoAccess = {
            enabled: async () => state.enabled,
            async current() {
                return state.enabled && state.hasTarget
            },
            async resolveTarget(input) {
                return state.hasTarget
                    ? {
                          connectionId: 'conn-google',
                          modelId: input.modelId ?? defaultVideoModelId,
                          providerConnectionId: 'conn-google',
                      }
                    : undefined
            },
            async canEditProject() {
                return state.canEdit
            },
            jobs,
        }

        return await run({
            database,
            access,
            setEnabled: value => {
                state.enabled = value
            },
            setCanEdit: value => {
                state.canEdit = value
            },
            setHasTarget: value => {
                state.hasTarget = value
            },
        })
    } finally {
        await closeTestDatabase(database)
    }
}

function toolInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return { project: projectId, prompt: 'a glass koi pond', ...overrides }
}

describe('generate_video tool', () => {
    test('the spec always requires approval', () => {
        expect(generateVideoToolSpec.name).toBe(generateVideoToolName)
        expect(generateVideoToolSpec.approval).toBe(true)
        expect(generateVideoToolSpec.write).toBe(true)
    })

    test('labs off refuses and records no job', async () => {
        await withFixture(async ({ access, setEnabled, database }) => {
            setEnabled(false)
            await expect(
                runGenerateVideoTool(toolInput(), fakeApi(), snapshot, access, { userId }, () => t0)
            ).rejects.toThrowError(AssistantToolError)
            expect(await createMediaGenerationStore(database).listJobs(projectId)).toEqual([])
        })
    })

    test('a missing approval snapshot refuses before anything is queued', async () => {
        await withFixture(async ({ access, database }) => {
            await expect(
                runGenerateVideoTool(
                    toolInput(),
                    fakeApi(),
                    undefined,
                    access,
                    { userId },
                    () => t0
                )
            ).rejects.toThrowError(/approval/)
            expect(await createMediaGenerationStore(database).listJobs(projectId)).toEqual([])
        })
    })

    test('automation runs refuse video generation even with every grant', async () => {
        expect(classifyAutomationTool(generateVideoToolName)).toBe('mutating')
        const guard = createAutomationPolicyGuard({
            automationId: 'automation-1',
            projectId,
            readAutomation: async () => ({
                status: 'active',
                allowedActions: ['draft', 'schedule', 'publish', 'reply_comments'],
                channelIds: null,
                maxActionsPerRun: 10,
            }),
        })
        const decision = await guard.check({
            id: 'call-1',
            name: generateVideoToolName,
            arguments: toolInput(),
        })
        expect(decision.kind).toBe('block')
        if (decision.kind === 'block') expect(decision.reason).toContain('provider credits')
        expect(guard.mutatingActionsCount).toBe(0)
        expect(guard.blockedAttempts).toHaveLength(1)
    })

    test('a viewer is refused before any job exists', async () => {
        await withFixture(async ({ access, setCanEdit, database }) => {
            setCanEdit(false)
            await expect(
                runGenerateVideoTool(
                    toolInput(),
                    fakeApi(),
                    snapshot,
                    access,
                    { userId, callId: 'viewer-1' },
                    () => t0
                )
            ).rejects.toThrowError(/editor role/)
            expect(await createMediaGenerationStore(database).listJobs(projectId)).toEqual([])
        })
    })

    test('without a Google connection the tool refuses and queues nothing', async () => {
        await withFixture(async ({ access, setHasTarget, database }) => {
            setHasTarget(false)
            await expect(
                runGenerateVideoTool(toolInput(), fakeApi(), snapshot, access, { userId }, () => t0)
            ).rejects.toThrowError(/Google connection/)
            expect(await createMediaGenerationStore(database).listJobs(projectId)).toEqual([])
        })
    })

    test('invalid duration, aspect ratio and prompt are refused without a job', async () => {
        await withFixture(async ({ access, database }) => {
            for (const overrides of [
                { durationSeconds: 2 },
                { durationSeconds: 16 },
                { durationSeconds: 2.5 },
                { durationSeconds: '5' },
                { aspectRatio: '4:3' },
                { prompt: '   ' },
                { prompt: 'x'.repeat(2001) },
            ]) {
                await expect(
                    runGenerateVideoTool(
                        toolInput(overrides),
                        fakeApi(),
                        snapshot,
                        access,
                        { userId },
                        () => t0
                    )
                ).rejects.toThrowError(AssistantToolError)
            }
            expect(await createMediaGenerationStore(database).listJobs(projectId)).toEqual([])
        })
    })

    test('success queues one unfenced video job and returns its job block', async () => {
        await withFixture(async ({ access, database }) => {
            const result = await runGenerateVideoTool(
                toolInput({ durationSeconds: 8, aspectRatio: '9:16', model: 'custom-omni' }),
                fakeApi(),
                snapshot,
                access,
                { userId, callId: 'call-1' },
                () => t0
            )
            expect(result.text).toContain('Queued')
            expect(result.text).toContain('media library')
            expect(result.block.kind).toBe('media-generation-job')
            if (result.block.kind !== 'media-generation-job')
                throw new Error('expected media-generation-job block')
            expect(result.block).toMatchObject({
                projectId,
                modality: 'video',
                status: 'queued',
                prompt: 'a glass koi pond',
                model: 'custom-omni',
                durationSeconds: 8,
                aspectRatio: '9:16',
            })

            const jobs = createMediaGenerationStore(database)
            const recorded = await jobs.listJobs(projectId)
            expect(recorded).toHaveLength(1)
            expect(recorded[0]).toMatchObject({
                id: result.block.jobId,
                modality: 'video',
                status: 'queued',
                modelId: 'custom-omni',
                providerConnectionId: 'conn-google',
                idempotencyKey: 'call-call-1',
                effectStartedAt: null,
                externalJobId: null,
                mediaAssetId: null,
            })
            expect(JSON.parse(recorded[0]!.parametersJson)).toMatchObject({
                durationSeconds: 8,
                aspectRatio: '9:16',
                requestedModel: 'custom-omni',
            })
            expect(recorded[0]?.estimatedCostMicros).toBe(8 * 69_500)
        })
    })

    test('the approval card shows the estimated cost for the clip length', async () => {
        const snap = await captureApprovalSnapshot(
            'generate_video',
            { project: projectId, prompt: 'a glass koi pond' },
            fakeApi()
        )
        expect(snap.summaryLines).toContain('Estimated cost: ~$0.35')

        const longSnap = await captureApprovalSnapshot(
            'generate_video',
            { project: projectId, prompt: 'a glass koi pond', durationSeconds: 15 },
            fakeApi()
        )
        expect(longSnap.summaryLines).toContain('Estimated cost: ~$1.04')
    })

    test('defaults are a 5 second 16:9 clip on the default model', async () => {
        await withFixture(async ({ access, database }) => {
            const result = await runGenerateVideoTool(
                toolInput(),
                fakeApi(),
                snapshot,
                access,
                { userId },
                () => t0
            )
            expect(result.block).toMatchObject({
                kind: 'media-generation-job',
                model: defaultVideoModelId,
                durationSeconds: 5,
                aspectRatio: '16:9',
            })
            const recorded = await createMediaGenerationStore(database).listJobs(projectId)
            expect(recorded[0]?.estimatedCostMicros).toBe(5 * 69_500)
        })
    })

    test('a retry with the same callId replays the same job and queues nothing new', async () => {
        await withFixture(async ({ access, database }) => {
            const actor = { userId, callId: 'retry-1' }
            const first = await runGenerateVideoTool(
                toolInput(),
                fakeApi(),
                snapshot,
                access,
                actor,
                () => t0
            )
            const second = await runGenerateVideoTool(
                toolInput(),
                fakeApi(),
                snapshot,
                access,
                actor,
                () => t0
            )
            expect(second.block).toEqual(first.block)
            expect(second.text).toContain('already in progress')
            expect(await createMediaGenerationStore(database).listJobs(projectId)).toHaveLength(1)
        })
    })

    test('a retry after completion replays the stored asset block', async () => {
        await withFixture(async ({ access, database }) => {
            await database.sql
                .statement(
                    `insert into media_assets (
                        id, project_id, original_filename, state, created_by_actor_id, created_at, updated_at
                     ) values ('asset-vid', ?1, 'clip.mp4', 'ready', 'actor-vid', ?2, ?2)`
                )
                .run(projectId, t0)
            const jobs = createMediaGenerationStore(database, { now: () => t0 })
            const seeded = await jobs.reserveVideoJob({
                projectId,
                userId,
                prompt: 'a glass koi pond',
                idempotencyKey: 'call-done-1',
                at: t0,
            })
            expect(seeded.kind).toBe('reserved')
            await jobs.markSubmitting({
                id: seeded.job.id,
                leaseOwner: 'runner',
                at: t0,
                leaseExpiresAt: t0 + 60_000,
            })
            await jobs.completeJob({ id: seeded.job.id, mediaAssetId: 'asset-vid', at: t0 })

            const result = await runGenerateVideoTool(
                toolInput(),
                fakeApi(),
                snapshot,
                access,
                { userId, callId: 'done-1' },
                () => t0
            )
            expect(result.block).toMatchObject({
                kind: 'media-asset',
                projectId,
                mediaAssetId: 'asset-vid',
                jobId: seeded.job.id,
            })
            expect(await jobs.listJobs(projectId)).toHaveLength(1)
        })
    })
})

describe('google video adapter', () => {
    test('submit posts a background interaction with the key header and returns its id', async () => {
        const seen: { url: string; method?: string; key?: string; body?: unknown }[] = []
        const adapter = createGoogleVideoAdapter({
            transport: async (url, init) => {
                seen.push({
                    url,
                    method: init.method,
                    key: init.headers?.['x-goog-api-key'],
                    body: init.body === undefined ? undefined : JSON.parse(init.body),
                })
                return Response.json({ id: 'interaction-1' })
            },
        })
        const submitted = await adapter.submit({
            apiKey: 'secret-key-123',
            modelId: defaultVideoModelId,
            prompt: 'a koi pond',
            durationSeconds: 5,
            aspectRatio: '16:9',
            signal: AbortSignal.timeout(5000),
        })
        expect(submitted.externalJobId).toBe('interaction-1')
        expect(seen).toHaveLength(1)
        expect(seen[0]?.url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
        expect(seen[0]?.method).toBe('POST')
        expect(seen[0]?.key).toBe('secret-key-123')
        expect(seen[0]?.body).toMatchObject({
            model: defaultVideoModelId,
            input: 'a koi pond',
            background: true,
            duration_seconds: 5,
            aspect_ratio: '16:9',
        })
    })

    test('poll maps pending, a uri result, inline bytes and failure', async () => {
        const bodies = [
            { status: 'in_progress' },
            { status: 'completed', output_video: { uri: 'https://files.example.test/clip.mp4' } },
            {
                status: 'completed',
                steps: [
                    {
                        content: [
                            {
                                type: 'video',
                                data: Buffer.from('fake-mp4').toString('base64'),
                                mimeType: 'video/mp4',
                            },
                        ],
                    },
                ],
            },
            { status: 'failed', error: { message: 'refused by policy (secret-key-123)' } },
        ]
        const adapter = createGoogleVideoAdapter({
            transport: async () => Response.json(bodies.shift() ?? { status: 'pending' }),
        })
        const base = {
            apiKey: 'secret-key-123',
            externalJobId: 'interaction-1',
            signal: AbortSignal.timeout(5000),
        }
        expect(await adapter.poll(base)).toEqual({ status: 'pending' })
        expect(await adapter.poll(base)).toEqual({
            status: 'ready',
            downloadUrl: 'https://files.example.test/clip.mp4',
            mimeType: 'video/mp4',
        })
        const inline = await adapter.poll(base)
        expect(inline.status).toBe('ready')
        if (inline.status === 'ready')
            expect(new TextDecoder().decode(inline.inlineBytes)).toBe('fake-mp4')
        const failed = await adapter.poll(base)
        expect(failed.status).toBe('failed')
        if (failed.status === 'failed') {
            expect(failed.message).toContain('refused by policy')
            expect(failed.message).not.toContain('secret-key-123')
        }
    })

    test('an HTTP error surfaces the status without leaking the key', async () => {
        const adapter = createGoogleVideoAdapter({
            transport: async () => new Response('bad key secret-key-123', { status: 403 }),
        })
        await expect(
            adapter.submit({
                apiKey: 'secret-key-123',
                modelId: defaultVideoModelId,
                prompt: 'x',
                durationSeconds: 5,
                aspectRatio: '16:9',
                signal: AbortSignal.timeout(5000),
            })
        ).rejects.toThrow(/403/)
        await expect(
            adapter.poll({
                apiKey: 'secret-key-123',
                externalJobId: 'x',
                signal: AbortSignal.timeout(5000),
            })
        ).rejects.toThrow(/\[key\]/)
    })

    test('submit classifies definite refusals separately from ambiguous failures', async () => {
        const submit = {
            apiKey: 'secret-key-123',
            modelId: defaultVideoModelId,
            prompt: 'x',
            durationSeconds: 5,
            aspectRatio: '16:9' as const,
            signal: AbortSignal.timeout(5000),
        }
        const kindOf = async (adapter: ReturnType<typeof createGoogleVideoAdapter>) => {
            try {
                await adapter.submit(submit)
                return 'accepted'
            } catch (error) {
                if (error instanceof VideoSubmitError) return error.kind
                throw error
            }
        }

        // A parsed 4xx error body is a definite refusal: nothing was charged.
        const refused = createGoogleVideoAdapter({
            transport: async () =>
                Response.json({ error: { message: 'bad prompt' } }, { status: 400 }),
        })
        expect(await kindOf(refused)).toBe('rejected')

        // A 4xx without a parsable provider error may still have landed.
        const opaque4xx = createGoogleVideoAdapter({
            transport: async () => new Response('<html>denied</html>', { status: 403 }),
        })
        expect(await kindOf(opaque4xx)).toBe('ambiguous')

        // A 5xx is never definite, even with a JSON body.
        const serverError = createGoogleVideoAdapter({
            transport: async () => Response.json({ error: { message: 'boom' } }, { status: 503 }),
        })
        expect(await kindOf(serverError)).toBe('ambiguous')

        // A network failure leaves the outcome unknown.
        const unreachable = createGoogleVideoAdapter({
            transport: async () => {
                throw new TypeError('fetch failed')
            },
        })
        expect(await kindOf(unreachable)).toBe('ambiguous')

        // An accepted reply without a job id cannot be polled or safely retried.
        const noId = createGoogleVideoAdapter({
            transport: async () => Response.json({ status: 'queued' }),
        })
        expect(await kindOf(noId)).toBe('ambiguous')

        // An unreadable success body is ambiguous too.
        const garbled = createGoogleVideoAdapter({
            transport: async () => new Response('not json', { status: 200 }),
        })
        expect(await kindOf(garbled)).toBe('ambiguous')
    })

    test('a submit that times out is ambiguous, while poll stays a plain error', async () => {
        const hanging = (_url: string, init: { signal?: AbortSignal }) =>
            new Promise<Response>((_resolve, reject) => {
                init.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
                    once: true,
                })
            })
        const adapter = createGoogleVideoAdapter({ transport: hanging, timeoutMs: 10 })
        const submitError = await adapter
            .submit({
                apiKey: 'secret-key-123',
                modelId: defaultVideoModelId,
                prompt: 'x',
                durationSeconds: 5,
                aspectRatio: '16:9',
                signal: AbortSignal.timeout(5000),
            })
            .catch((error: unknown) => error)
        expect(submitError).toBeInstanceOf(VideoSubmitError)
        if (submitError instanceof VideoSubmitError) {
            expect(submitError.kind).toBe('ambiguous')
            expect(submitError.message).toContain('did not answer in time')
        }
        await expect(
            adapter.poll({
                apiKey: 'secret-key-123',
                externalJobId: 'x',
                signal: AbortSignal.timeout(5000),
            })
        ).rejects.toThrow(/did not answer in time/)
    })
})
