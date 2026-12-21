import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
    createMediaAssetStore,
    createMediaGenerationStore,
    type DatabaseHandle,
    type MediaGenerationStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'
import { createLocalMediaStore } from '@postdot/media'

import {
    createMediaGenerationRuntime,
    type MediaGenerationRuntimeOptions,
} from './media-generation-runtime'
import { VideoSubmitError, type VideoPollResult, type VideoProviderAdapter } from './video-tools'

/**
 * The runner's money contract, exercised against the real job store and
 * media pipeline with a scripted provider: a happy clip lands with AI
 * provenance, a crash after the fence parks `submit_ambiguous` instead of
 * paying twice, a lapsed running job resumes polling, and oversize or
 * provider failure fails the job without leaving a phantom asset.
 */

const projectId = 'project-run'
const userId = 'ada'
const t0 = Date.UTC(2026, 5, 15, 12)
const mp4Bytes = new Uint8Array(
    await Bun.file(
        new URL('../../../../../packages/db/src/fixtures/video-h264.mp4', import.meta.url)
    ).arrayBuffer()
)

interface Fixture {
    database: DatabaseHandle
    jobs: MediaGenerationStore
    media: ReturnType<typeof createMediaAssetStore>
    calls: { submit: number; poll: number; download: number }
    adapter: VideoProviderAdapter
    runtime: ReturnType<typeof createMediaGenerationRuntime>
    setNow: (value: number) => void
    setPollResults: (results: readonly VideoPollResult[]) => void
    setDownloadBytes: (bytes: Uint8Array) => void
    setSubmitError: (error: Error | undefined) => void
    setLabsEnabled: (value: boolean) => void
    /** During the next download, hand this job's lease to a thief runner. */
    stealLeaseOnDownload: (jobId: string) => void
}

async function withFixture<T>(
    run: (fixture: Fixture) => Promise<T>,
    options: { maxObjectBytes?: number; missingKey?: boolean } = {}
): Promise<T> {
    const rootDirectory = await mkdtemp(join(tmpdir(), 'postdot-media-generation-'))
    const { database } = await openTestDatabase()
    try {
        await database.sql
            .statement('insert into "projects" ("id", "name", "workspace_id") values (?1, ?2, ?3)')
            .run(projectId, 'Project Run', await seedTestWorkspace(database))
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
            .run('actor-run', projectId, 'human', userId, 'Ada')

        const media = createMediaAssetStore(
            database,
            createLocalMediaStore({
                storeId: 'local-default',
                rootDirectory,
                maxObjectBytes: options.maxObjectBytes ?? 2_000_000,
            }),
            {
                now: () => t0,
                inspectionLimits: {
                    maxHeaderBytes: Math.min(1_048_576, options.maxObjectBytes ?? 2_000_000),
                    maxPixels: 100_000_000,
                },
            }
        )
        const jobs = createMediaGenerationStore(database, { now: () => t0 })

        const calls = { submit: 0, poll: 0, download: 0 }
        const state: {
            now: number
            pollResults: VideoPollResult[]
            downloadBytes: Uint8Array
            submitError: Error | undefined
            labsEnabled: boolean
            stealJobId: string | null
        } = {
            now: t0,
            pollResults: [
                {
                    status: 'ready',
                    downloadUrl: 'https://files.example.test/clip.mp4',
                    mimeType: 'video/mp4',
                },
            ],
            downloadBytes: mp4Bytes,
            submitError: undefined,
            labsEnabled: true,
            stealJobId: null,
        }
        const adapter: VideoProviderAdapter = {
            async submit() {
                calls.submit += 1
                if (state.submitError !== undefined) throw state.submitError
                return { externalJobId: 'ext-1' }
            },
            async poll() {
                calls.poll += 1
                return state.pollResults.shift() ?? { status: 'pending' }
            },
        }
        const runtimeOptions: MediaGenerationRuntimeOptions = {
            jobs,
            media,
            adapter,
            resolveApiKey: () => (options.missingKey === true ? undefined : 'test-key'),
            enabled: async () => state.labsEnabled,
            now: () => state.now,
            sleep: async () => {},
            pollIntervalMs: 0,
            download: async () => {
                calls.download += 1
                if (state.stealJobId !== null) {
                    await database.sql
                        .statement(
                            `update "media_generation_jobs"
                             set "lease_owner" = 'thief-runner', "lease_expires_at" = ?2
                             where "id" = ?1`
                        )
                        .run(state.stealJobId, t0 - 1)
                }
                return { bytes: state.downloadBytes, contentType: 'video/mp4' }
            },
        }

        return await run({
            database,
            jobs,
            media,
            calls,
            adapter,
            runtime: createMediaGenerationRuntime(runtimeOptions),
            setNow: value => {
                state.now = value
            },
            setPollResults: results => {
                state.pollResults = [...results]
            },
            setDownloadBytes: bytes => {
                state.downloadBytes = bytes
            },
            setSubmitError: error => {
                state.submitError = error
            },
            setLabsEnabled: value => {
                state.labsEnabled = value
            },
            stealLeaseOnDownload: jobId => {
                state.stealJobId = jobId
            },
        })
    } finally {
        await closeTestDatabase(database)
        await rm(rootDirectory, { recursive: true, force: true })
    }
}

async function queueVideo(jobs: MediaGenerationStore, key = 'call-1') {
    const reserved = await jobs.reserveVideoJob({
        projectId,
        userId,
        providerConnectionId: 'conn-google',
        modelId: 'gemini-omni-1.2-flash',
        prompt: 'a glass koi pond',
        parameters: { durationSeconds: 5, aspectRatio: '16:9' },
        idempotencyKey: key,
        at: t0,
    })
    if (reserved.kind !== 'reserved') throw new Error('expected a fresh reservation')
    return reserved.job
}

describe('media generation runtime', () => {
    test('happy path: queued job submits once, polls, downloads and lands with provenance', async () => {
        await withFixture(async ({ jobs, media, runtime, calls, setPollResults }) => {
            const job = await queueVideo(jobs)
            setPollResults([
                { status: 'pending' },
                {
                    status: 'ready',
                    downloadUrl: 'https://files.example.test/clip.mp4',
                    mimeType: 'video/mp4',
                },
            ])

            await runtime.tick()

            expect(calls.submit).toBe(1)
            expect(calls.poll).toBe(2)
            expect(calls.download).toBe(1)
            const completed = await jobs.getJob(projectId, job.id)
            expect(completed?.status).toBe('completed')
            expect(completed?.externalJobId).toBe('ext-1')
            expect(completed?.effectStartedAt).toBe(t0)
            expect(completed?.mediaAssetId).not.toBeNull()

            const row = await media.getAsset(projectId, completed!.mediaAssetId!, userId)
            expect(row?.asset.state).toBe('ready')
            expect(row?.asset.generation).toEqual({
                origin: 'ai-generated',
                model: 'gemini-omni-1.2-flash',
                prompt: 'a glass koi pond',
                generatedAt: new Date(t0).toISOString(),
            })
            expect(row?.asset.originalFilename).toBe(`generated-${job.id}.mp4`)
        })
    })

    test('a second tick submits nothing more for a completed job', async () => {
        await withFixture(async ({ jobs, runtime, calls }) => {
            await queueVideo(jobs)
            await runtime.tick()
            await runtime.tick()
            expect(calls.submit).toBe(1)
            expect(await jobs.listJobs(projectId)).toHaveLength(1)
        })
    })

    test('inline provider bytes ingest without a download', async () => {
        await withFixture(async ({ jobs, runtime, calls, setPollResults }) => {
            await queueVideo(jobs)
            setPollResults([{ status: 'ready', inlineBytes: mp4Bytes, mimeType: 'video/mp4' }])
            await runtime.tick()
            expect(calls.submit).toBe(1)
            expect(calls.download).toBe(0)
            const completed = (await jobs.listJobs(projectId))[0]
            expect(completed?.status).toBe('completed')
        })
    })

    test('a crash after the fence parks submit_ambiguous and never re-submits', async () => {
        await withFixture(async ({ jobs, runtime, calls, setNow }) => {
            const job = await queueVideo(jobs)
            // The runner claimed and fenced the row, then died before/during submit.
            expect(
                await jobs.claimVideoJob({
                    id: job.id,
                    leaseOwner: 'dead-runner',
                    at: t0,
                    leaseExpiresAt: t0 + 1000,
                })
            ).toBe('submit')
            setNow(t0 + 2000)

            await runtime.tick()

            expect(calls.submit).toBe(0)
            const parked = await jobs.getJob(projectId, job.id)
            expect(parked?.status).toBe('submit_ambiguous')
            expect(parked?.errorMessage).toContain('may have been charged')
            expect(parked?.leaseOwner).toBeNull()
        })
    })

    test('a lapsed running job resumes polling without submitting again', async () => {
        await withFixture(async ({ jobs, runtime, calls, setNow }) => {
            const job = await queueVideo(jobs)
            expect(
                await jobs.claimVideoJob({
                    id: job.id,
                    leaseOwner: 'dead-runner',
                    at: t0,
                    leaseExpiresAt: t0 + 1000,
                })
            ).toBe('submit')
            expect(
                await jobs.markRunning({ id: job.id, externalJobId: 'ext-9', at: t0 + 100 })
            ).toBe(true)
            setNow(t0 + 2000)

            await runtime.tick()

            expect(calls.submit).toBe(0)
            expect(calls.poll).toBeGreaterThan(0)
            const completed = await jobs.getJob(projectId, job.id)
            expect(completed?.status).toBe('completed')
            expect(completed?.externalJobId).toBe('ext-9')
        })
    })

    test('an oversized download fails the job and stores no asset', async () => {
        await withFixture(
            async ({ jobs, runtime, calls }) => {
                await queueVideo(jobs)
                await runtime.tick()
                expect(calls.submit).toBe(1)
                const failed = (await jobs.listJobs(projectId))[0]
                expect(failed?.status).toBe('failed')
                expect(failed?.errorMessage).toContain('too large')
                expect(failed?.mediaAssetId).toBeNull()
            },
            { maxObjectBytes: 1024 }
        )
    })

    test('a provider failure fails the job with its message and no asset', async () => {
        await withFixture(async ({ jobs, runtime, setPollResults }) => {
            await queueVideo(jobs)
            setPollResults([{ status: 'failed', message: 'refused by policy' }])
            await runtime.tick()
            const failed = (await jobs.listJobs(projectId))[0]
            expect(failed?.status).toBe('failed')
            expect(failed?.errorMessage).toContain('refused by policy')
            expect(failed?.mediaAssetId).toBeNull()
        })
    })

    test('a missing connection key fails the fenced job without submitting', async () => {
        await withFixture(
            async ({ jobs, runtime, calls }) => {
                await queueVideo(jobs)
                await runtime.tick()
                expect(calls.submit).toBe(0)
                const failed = (await jobs.listJobs(projectId))[0]
                expect(failed?.status).toBe('failed')
                expect(failed?.errorMessage).toContain('no longer available')
                expect(failed?.effectStartedAt).toBe(t0)
            },
            { missingKey: true }
        )
    })

    test('an ambiguous submit parks submit_ambiguous, never failed', async () => {
        await withFixture(async ({ jobs, runtime, calls, setSubmitError }) => {
            const job = await queueVideo(jobs)
            setSubmitError(
                new VideoSubmitError('ambiguous', 'The Google video API did not answer in time.')
            )

            await runtime.tick()

            expect(calls.submit).toBe(1)
            const parked = await jobs.getJob(projectId, job.id)
            expect(parked?.status).toBe('submit_ambiguous')
            expect(parked?.errorMessage).toContain('may have been charged')
            expect(parked?.effectStartedAt).toBe(t0)
            expect(parked?.leaseOwner).toBeNull()
            expect(parked?.mediaAssetId).toBeNull()

            // A later tick never submits it again either.
            await runtime.tick()
            expect(calls.submit).toBe(1)
        })
    })

    test('a definite provider rejection fails the job without parking', async () => {
        await withFixture(async ({ jobs, runtime, calls, setSubmitError }) => {
            const job = await queueVideo(jobs)
            setSubmitError(
                new VideoSubmitError(
                    'rejected',
                    'The Google video API refused the request (400): bad prompt'
                )
            )

            await runtime.tick()

            expect(calls.submit).toBe(1)
            const failed = await jobs.getJob(projectId, job.id)
            expect(failed?.status).toBe('failed')
            expect(failed?.errorMessage).toContain('refused the request (400)')
            expect(failed?.mediaAssetId).toBeNull()
        })
    })

    test('a lease stolen during download aborts before ingest, storing no asset', async () => {
        await withFixture(async ({ jobs, runtime, calls, database, stealLeaseOnDownload }) => {
            const job = await queueVideo(jobs)
            stealLeaseOnDownload(job.id)

            await runtime.tick()

            expect(calls.submit).toBe(1)
            expect(calls.download).toBe(1)
            const stolen = await jobs.getJob(projectId, job.id)
            expect(stolen?.status).not.toBe('completed')
            expect(stolen?.mediaAssetId).toBeNull()
            expect(stolen?.leaseOwner).toBe('thief-runner')
            const assets = await database.sql
                .statement<{ readonly count: number }>(
                    `select count(*) as "count" from "media_assets" where "project_id" = ?1`
                )
                .get(projectId)
            expect(Number(assets?.count ?? -1)).toBe(0)
        })
    })

    test('while the Labs gate is off the runner claims nothing', async () => {
        await withFixture(async ({ jobs, runtime, calls, setLabsEnabled }) => {
            const job = await queueVideo(jobs)
            setLabsEnabled(false)

            await runtime.tick()

            expect(calls.submit).toBe(0)
            const waiting = await jobs.getJob(projectId, job.id)
            expect(waiting?.status).toBe('queued')
            expect(waiting?.effectStartedAt).toBeNull()
            expect(waiting?.leaseOwner).toBeNull()
        })
    })
})
