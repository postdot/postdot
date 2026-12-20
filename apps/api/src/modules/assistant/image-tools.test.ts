import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { AssistantApprovalSnapshot } from '@postdot/core'
import { createMediaAssetStore, createMediaGenerationStore, type DatabaseHandle } from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'
import { createLocalMediaStore } from '@postdot/media'

import { AssistantToolError, type AssistantApi } from './assistant-tools'
import { classifyAutomationTool, createAutomationPolicyGuard } from './automation-policy-guard'
import {
    generateImageToolName,
    generateImageToolSpec,
    ingestGeneratedImage,
    runGenerateImageTool,
    type AssistantImageAccess,
    type AssistantImageTarget,
    type AssistantImagesResult,
} from './image-tools'

/**
 * The spend-bearing tool's contract: Labs off, a missing approval, the monthly
 * cap and a provider error must each stop before any asset exists, and a
 * success must land in the media library with its provenance recorded. The
 * media pipeline and job store are the real ones; only the provider is fake.
 */

const projectId = 'project-img'
const userId = 'ada'
const t0 = Date.UTC(2026, 5, 15, 12)
const pngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII='
const snapshot: AssistantApprovalSnapshot = {
    project: { id: projectId, name: 'Project Img', timeZone: 'UTC' },
    targets: [],
    summaryLines: ['Image prompt: a glass koi poster'],
}

function fakeApi(): AssistantApi {
    return {
        now: () => t0,
        async call(method, path) {
            if (method === 'GET' && path === '/api/projects')
                return {
                    status: 200,
                    body: {
                        projects: [{ id: projectId, name: 'Project Img', timeZone: 'UTC' }],
                    },
                }
            throw new Error(`unexpected api call ${method} ${path}`)
        },
    }
}

interface Fixture {
    database: DatabaseHandle
    media: ReturnType<typeof createMediaAssetStore>
    access: AssistantImageAccess
    calls: { generate: number }
    setEnabled: (value: boolean) => void
    setResult: (result: AssistantImagesResult) => void
    setCanEdit: (value: boolean) => void
    setMaxBytes: (value: number) => void
}

async function withFixture<T>(
    run: (fixture: Fixture) => Promise<T>,
    options: { cap?: number } = {}
): Promise<T> {
    const rootDirectory = await mkdtemp(join(tmpdir(), 'postdot-image-tools-'))
    const { database } = await openTestDatabase()
    try {
        await database.sql
            .statement('insert into "projects" ("id", "name", "workspace_id") values (?1, ?2, ?3)')
            .run(projectId, 'Project Img', await seedTestWorkspace(database))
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
            .run('actor-img', projectId, 'human', userId, 'Ada')
        if (options.cap !== undefined)
            await database.sql
                .statement(
                    `insert into "installation_assistant_config"
                        ("id", "monthly_image_generation_cap", "updated_at")
                     values ('default', ?1, ?2)`
                )
                .run(options.cap, t0)

        const media = createMediaAssetStore(
            database,
            createLocalMediaStore({
                storeId: 'local-default',
                rootDirectory,
                maxObjectBytes: 2_000_000,
            }),
            { now: () => t0 }
        )
        const jobs = createMediaGenerationStore(database, { now: () => t0 })

        const calls = { generate: 0 }
        const state = {
            enabled: true,
            canEdit: true,
            maxBytes: 2_000_000,
            result: {
                stopReason: 'stop',
                model: 'test-image-model',
                provider: 'openrouter',
                images: [{ data: pngBase64, mimeType: 'image/png' }],
            } as AssistantImagesResult,
        }
        const access: AssistantImageAccess = {
            enabled: async () => state.enabled,
            async current() {
                return state.enabled
            },
            async resolveTarget() {
                return state.enabled
                    ? {
                          config: {
                              provider: 'openrouter',
                              model: 'chat-model',
                              contextWindow: null,
                              connectionId: 'conn-1',
                          } as AssistantImageTarget['config'],
                          modelId: 'test-image-model',
                          providerConnectionId: 'conn-1',
                      }
                    : undefined
            },
            async generateImages() {
                calls.generate += 1
                return state.result
            },
            async canEditProject() {
                return state.canEdit
            },
            async maxImageBytes() {
                return state.maxBytes
            },
            jobs,
            ingestGenerated: input => ingestGeneratedImage(media, input),
        }

        return await run({
            database,
            media,
            access,
            calls,
            setEnabled: value => {
                state.enabled = value
            },
            setResult: result => {
                state.result = result
            },
            setCanEdit: value => {
                state.canEdit = value
            },
            setMaxBytes: value => {
                state.maxBytes = value
            },
        })
    } finally {
        await closeTestDatabase(database)
        await rm(rootDirectory, { recursive: true, force: true })
    }
}

function toolInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return { project: projectId, prompt: 'a glass koi poster', ...overrides }
}

describe('generate_image tool', () => {
    test('the spec always requires approval', () => {
        expect(generateImageToolSpec.name).toBe(generateImageToolName)
        expect(generateImageToolSpec.approval).toBe(true)
        expect(generateImageToolSpec.write).toBe(true)
    })

    test('labs off refuses before the provider is called and records no job', async () => {
        await withFixture(async ({ access, calls, setEnabled, database }) => {
            setEnabled(false)
            await expect(
                runGenerateImageTool(toolInput(), fakeApi(), snapshot, access, { userId }, () => t0)
            ).rejects.toThrowError(AssistantToolError)
            expect(calls.generate).toBe(0)
            const jobs = createMediaGenerationStore(database)
            expect(await jobs.listJobs(projectId)).toEqual([])
        })
    })

    test('a missing approval snapshot refuses before anything is spent', async () => {
        await withFixture(async ({ access, calls }) => {
            await expect(
                runGenerateImageTool(
                    toolInput(),
                    fakeApi(),
                    undefined,
                    access,
                    { userId },
                    () => t0
                )
            ).rejects.toThrowError(/approval/)
            expect(calls.generate).toBe(0)
        })
    })

    test('automation runs refuse image generation even with every grant', async () => {
        expect(classifyAutomationTool(generateImageToolName)).toBe('mutating')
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
            name: generateImageToolName,
            arguments: toolInput(),
        })
        expect(decision.kind).toBe('block')
        if (decision.kind === 'block') expect(decision.reason).toContain('provider credits')
        expect(guard.mutatingActionsCount).toBe(0)
        expect(guard.blockedAttempts).toHaveLength(1)
    })

    test('a provider error fails the fenced job and stores no asset', async () => {
        await withFixture(async ({ access, database, setResult }) => {
            setResult({
                stopReason: 'error',
                errorMessage: 'provider exploded',
                model: 'test-image-model',
                provider: 'openrouter',
                images: [],
            })
            await expect(
                runGenerateImageTool(toolInput(), fakeApi(), snapshot, access, { userId }, () => t0)
            ).rejects.toThrowError(/provider exploded/)
            const jobs = createMediaGenerationStore(database)
            const recorded = await jobs.listJobs(projectId)
            expect(recorded).toHaveLength(1)
            expect(recorded[0]?.status).toBe('failed')
            expect(recorded[0]?.effectStartedAt).toBe(t0)
            expect(recorded[0]?.mediaAssetId).toBeNull()
        })
    })

    test('the monthly cap refuses before a job or provider call exists', async () => {
        await withFixture(
            async ({ access, calls, database }) => {
                const jobs = createMediaGenerationStore(database, { now: () => t0 })
                const prior = await jobs.createJob({ projectId, userId, prompt: 'earlier', at: t0 })
                await jobs.markSubmitting({
                    id: prior.id,
                    leaseOwner: 'w',
                    at: t0,
                    leaseExpiresAt: t0 + 1000,
                })
                await expect(
                    runGenerateImageTool(
                        toolInput(),
                        fakeApi(),
                        snapshot,
                        access,
                        { userId },
                        () => t0
                    )
                ).rejects.toThrowError(/monthly image generation limit/)
                expect(calls.generate).toBe(0)
                expect(await jobs.listJobs(projectId)).toHaveLength(1)
            },
            { cap: 1 }
        )
    })

    test('success stores the image with provenance and returns only a media-asset block', async () => {
        await withFixture(async ({ access, database, media }) => {
            const result = await runGenerateImageTool(
                toolInput(),
                fakeApi(),
                snapshot,
                access,
                { userId },
                () => t0
            )
            expect(result.block.kind).toBe('media-asset')
            if (result.block.kind !== 'media-asset') throw new Error('expected media-asset block')
            expect(result.block.prompt).toBe('a glass koi poster')
            expect(result.block.model).toBe('test-image-model')
            expect(JSON.stringify(result.block)).not.toContain(pngBase64.slice(0, 40))

            const jobs = createMediaGenerationStore(database)
            const job = await jobs.getJob(projectId, result.block.jobId)
            expect(job?.status).toBe('completed')
            expect(job?.mediaAssetId).toBe(result.block.mediaAssetId)
            expect(job?.effectStartedAt).toBe(t0)

            const row = await database.sql
                .statement<{
                    generation_origin: string | null
                    generation_model: string | null
                    generation_prompt: string | null
                    generated_at: string | null
                }>(
                    `select "generation_origin", "generation_model", "generation_prompt", "generated_at"
                     from "media_assets" where "id" = ?1`
                )
                .get(result.block.mediaAssetId)
            expect(row).toEqual({
                generation_origin: 'ai-generated',
                generation_model: 'test-image-model',
                generation_prompt: 'a glass koi poster',
                generated_at: new Date(t0).toISOString(),
            })

            const asset = await media.getAsset(projectId, result.block.mediaAssetId, userId)
            expect(asset?.asset.generation).toEqual({
                origin: 'ai-generated',
                model: 'test-image-model',
                prompt: 'a glass koi poster',
                generatedAt: new Date(t0).toISOString(),
            })
            expect(asset?.asset.state).toBe('ready')
        })
    })

    test('a viewer is refused before any job or provider call', async () => {
        await withFixture(async ({ access, calls, setCanEdit, database }) => {
            setCanEdit(false)
            await expect(
                runGenerateImageTool(
                    toolInput(),
                    fakeApi(),
                    snapshot,
                    access,
                    { userId, callId: 'viewer-1' },
                    () => t0
                )
            ).rejects.toThrowError(/editor role/)
            expect(calls.generate).toBe(0)
            expect(await createMediaGenerationStore(database).listJobs(projectId)).toEqual([])
        })
    })

    test('a retry with the same callId after submission never calls the provider twice', async () => {
        await withFixture(async ({ access, calls, database }) => {
            const jobs = createMediaGenerationStore(database, { now: () => t0 })
            const reserved = await jobs.reserveImageJob({
                projectId,
                userId,
                prompt: 'a glass koi poster',
                idempotencyKey: 'call-retry-1',
                leaseOwner: `assistant:${userId}`,
                at: t0,
                leaseExpiresAt: t0 + 60_000,
            })
            expect(reserved.kind).toBe('reserved')

            await expect(
                runGenerateImageTool(
                    toolInput(),
                    fakeApi(),
                    snapshot,
                    access,
                    { userId, callId: 'retry-1' },
                    () => t0
                )
            ).rejects.toThrowError(/already in progress/)
            expect(calls.generate).toBe(0)
            expect(await jobs.listJobs(projectId)).toHaveLength(1)
        })
    })

    test('a retry with the same callId after completion replays the stored asset', async () => {
        await withFixture(async ({ access, calls }) => {
            const actor = { userId, callId: 'done-1' }
            const first = await runGenerateImageTool(
                toolInput(),
                fakeApi(),
                snapshot,
                access,
                actor,
                () => t0
            )
            const second = await runGenerateImageTool(
                toolInput(),
                fakeApi(),
                snapshot,
                access,
                actor,
                () => t0
            )
            expect(calls.generate).toBe(1)
            expect(second.block).toEqual(first.block)
        })
    })

    test('an oversized provider payload is refused from its base64 length, before storing', async () => {
        await withFixture(async ({ access, calls, setResult, setMaxBytes, database }) => {
            setMaxBytes(100)
            setResult({
                stopReason: 'stop',
                model: 'test-image-model',
                provider: 'openrouter',
                images: [{ data: 'A'.repeat(4000), mimeType: 'image/png' }],
            })
            await expect(
                runGenerateImageTool(
                    toolInput(),
                    fakeApi(),
                    snapshot,
                    access,
                    { userId, callId: 'big-1' },
                    () => t0
                )
            ).rejects.toThrowError(/too large/)
            expect(calls.generate).toBe(1)
            const jobs = await createMediaGenerationStore(database).listJobs(projectId)
            expect(jobs).toHaveLength(1)
            expect(jobs[0]?.status).toBe('failed')
            expect(jobs[0]?.mediaAssetId).toBeNull()
        })
    })
})
