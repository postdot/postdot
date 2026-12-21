import { describe, expect, test } from 'bun:test'

import type { DatabaseHandle } from './client'
import { createMediaGenerationStore } from './media-generation-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'

/**
 * The generation job ledger: the submission fence must never let a recovered
 * job spend twice, and the monthly cap must count every job that may have
 * spent money. A regression here is a billing bug, not a cosmetic one.
 */

const june = Date.UTC(2026, 5, 15, 12)
const may = Date.UTC(2026, 4, 20, 12)

async function seed(database: DatabaseHandle) {
    const projectId = 'project-gen'
    await database.sql
        .statement('insert into "projects" ("id", "name", "workspace_id") values (?1, ?2, ?3)')
        .run(projectId, 'Project Gen', await seedTestWorkspace(database))
    await database.sql
        .statement(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values ('ada', 'Ada', 'ada@postdot.local', 0, 1, 1)`
        )
        .run()
    await database.sql
        .statement(
            'insert into "actors" ("id", "project_id", "kind", "subject_id", "display_name") values (?1, ?2, ?3, ?4, ?5)'
        )
        .run('actor-gen', projectId, 'human', 'ada', 'Ada')
    return { projectId }
}

async function seedAsset(database: DatabaseHandle, projectId: string, assetId: string) {
    await database.sql
        .statement(
            `insert into media_assets (
                id, project_id, original_filename, state, created_by_actor_id, created_at, updated_at
             ) values (?1, ?2, ?3, 'ready', 'actor-gen', ?4, ?4)`
        )
        .run(assetId, projectId, `${assetId}.png`, june)
}

describe('media generation store', () => {
    test('fences submission once, then completes only from an in-flight status', async () => {
        const { database } = await openTestDatabase()
        try {
            const { projectId } = await seed(database)
            await seedAsset(database, projectId, 'asset-1')
            const store = createMediaGenerationStore(database, { now: () => june })

            const job = await store.createJob({
                projectId,
                userId: 'ada',
                prompt: 'a glass koi poster',
                modelId: 'test-image-model',
                providerConnectionId: 'conn-1',
            })
            expect(job.status).toBe('queued')
            expect(job.effectStartedAt).toBeNull()

            // Completion from queued is refused: nothing was ever submitted.
            expect(await store.completeJob({ id: job.id, mediaAssetId: 'asset-1', at: june })).toBe(
                false
            )

            const fenced = await store.markSubmitting({
                id: job.id,
                leaseOwner: 'assistant:ada',
                at: june,
                leaseExpiresAt: june + 60_000,
            })
            expect(fenced).toBe(true)
            const submitting = await store.getJob(projectId, job.id)
            expect(submitting?.status).toBe('submitting')
            expect(submitting?.effectStartedAt).toBe(june)

            // The fence is written once: a second submit attempt cannot move it.
            expect(
                await store.markSubmitting({
                    id: job.id,
                    leaseOwner: 'assistant:ada',
                    at: june + 1000,
                    leaseExpiresAt: june + 61_000,
                })
            ).toBe(false)

            expect(
                await store.completeJob({ id: job.id, mediaAssetId: 'asset-1', at: june + 2000 })
            ).toBe(true)
            const completed = await store.getJob(projectId, job.id)
            expect(completed?.status).toBe('completed')
            expect(completed?.mediaAssetId).toBe('asset-1')
            expect(completed?.completedAt).toBe(june + 2000)
            expect(completed?.leaseOwner).toBeNull()

            // A late failure from a superseded attempt cannot overwrite completion.
            expect(
                await store.failJob({ id: job.id, errorMessage: 'late failure', at: june + 3000 })
            ).toBe(false)
            expect((await store.getJob(projectId, job.id))?.status).toBe('completed')
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('recovery parks a fenced submission as submit_ambiguous and leaves a live lease alone', async () => {
        const { database } = await openTestDatabase()
        try {
            const { projectId } = await seed(database)
            const store = createMediaGenerationStore(database, { now: () => june })

            const interrupted = await store.createJob({ projectId, prompt: 'interrupted' })
            await store.markSubmitting({
                id: interrupted.id,
                leaseOwner: 'worker-1',
                at: june,
                leaseExpiresAt: june + 1000,
            })

            const live = await store.createJob({ projectId, prompt: 'still running' })
            await store.markSubmitting({
                id: live.id,
                leaseOwner: 'worker-2',
                at: june,
                leaseExpiresAt: june + 600_000,
            })

            const parked = await store.recoverInterruptedSubmissions({ at: june + 2000 })
            expect(parked).toEqual([interrupted.id])
            const recovered = await store.getJob(projectId, interrupted.id)
            expect(recovered?.status).toBe('submit_ambiguous')
            expect(recovered?.errorMessage).toContain('may have been charged')
            expect(recovered?.leaseOwner).toBeNull()
            // The parked fence blocks any re-submit through the normal path.
            expect(
                await store.markSubmitting({
                    id: interrupted.id,
                    leaseOwner: 'worker-3',
                    at: june + 3000,
                    leaseExpiresAt: june + 600_000,
                })
            ).toBe(false)
            expect((await store.getJob(projectId, live.id))?.status).toBe('submitting')
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('monthly cap counts billable jobs this month and ignores the rest', async () => {
        const { database } = await openTestDatabase()
        try {
            const { projectId } = await seed(database)
            await seedAsset(database, projectId, 'asset-cap')
            const store = createMediaGenerationStore(database, { now: () => june })

            // No cap row yet: unlimited.
            expect(await store.monthlyCapStatus()).toMatchObject({
                count: 0,
                cap: null,
                allowed: true,
            })

            await database.sql
                .statement(
                    `insert into "installation_assistant_config"
                        ("id", "monthly_image_generation_cap", "updated_at")
                     values ('default', 3, ?1)`
                )
                .run(june)

            const completedNow = await store.createJob({ projectId, prompt: 'done', at: june })
            await store.markSubmitting({
                id: completedNow.id,
                leaseOwner: 'w',
                at: june,
                leaseExpiresAt: june + 1000,
            })
            await store.completeJob({ id: completedNow.id, mediaAssetId: 'asset-cap', at: june })

            const completedLastMonth = await store.createJob({ projectId, prompt: 'old', at: may })
            await store.markSubmitting({
                id: completedLastMonth.id,
                leaseOwner: 'w',
                at: may,
                leaseExpiresAt: may + 1000,
            })
            await store.completeJob({
                id: completedLastMonth.id,
                mediaAssetId: 'asset-cap',
                at: may,
            })

            const failedNow = await store.createJob({ projectId, prompt: 'failed', at: june })
            await store.markSubmitting({
                id: failedNow.id,
                leaseOwner: 'w',
                at: june,
                leaseExpiresAt: june + 1000,
            })
            await store.failJob({ id: failedNow.id, errorMessage: 'nope', at: june })

            // A fenced failure still counts: the provider may have charged for it.
            // A job cancelled before the fence, and a fenced video job, do not.
            const cancelledQueued = await store.createJob({
                projectId,
                prompt: 'never submitted',
                at: june,
            })
            await store.cancelJob({ id: cancelledQueued.id, at: june })
            const videoNow = await store.createJob({
                projectId,
                prompt: 'a clip',
                modality: 'video',
                at: june,
            })
            await store.markSubmitting({
                id: videoNow.id,
                leaseOwner: 'w',
                at: june,
                leaseExpiresAt: june + 1000,
            })

            expect(await store.monthlyCapStatus()).toMatchObject({
                count: 2,
                cap: 3,
                allowed: true,
            })

            const submittingNow = await store.createJob({
                projectId,
                prompt: 'in flight',
                at: june,
            })
            await store.markSubmitting({
                id: submittingNow.id,
                leaseOwner: 'w',
                at: june,
                leaseExpiresAt: june + 1000,
            })
            expect(await store.monthlyCapStatus()).toMatchObject({
                count: 3,
                cap: 3,
                allowed: false,
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('lists one project newest first and never leaks another project job', async () => {
        const { database } = await openTestDatabase()
        try {
            const { projectId } = await seed(database)
            await database.sql
                .statement(
                    'insert into "projects" ("id", "name", "workspace_id") values (?1, ?2, ?3)'
                )
                .run('project-other', 'Other', await seedTestWorkspace(database))
            const store = createMediaGenerationStore(database, { now: () => june })

            const first = await store.createJob({ projectId, prompt: 'first', at: june })
            const second = await store.createJob({ projectId, prompt: 'second', at: june + 1000 })
            await store.createJob({
                projectId: 'project-other',
                prompt: 'foreign',
                at: june + 2000,
            })

            expect((await store.listJobs(projectId)).map(job => job.id)).toEqual([
                second.id,
                first.id,
            ])
            expect(await store.getJob(projectId, 'missing')).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('reserve atomically caps concurrent starts and replays one job per idempotency key', async () => {
        const { database } = await openTestDatabase()
        try {
            const { projectId } = await seed(database)
            const store = createMediaGenerationStore(database, { now: () => june })
            await database.sql
                .statement(
                    `insert into "installation_assistant_config"
                        ("id", "monthly_image_generation_cap", "updated_at")
                     values ('default', 2, ?1)`
                )
                .run(june)

            const attempts = await Promise.all(
                ['a', 'b', 'c', 'd', 'e'].map(key =>
                    store.reserveImageJob({
                        projectId,
                        userId: 'ada',
                        prompt: `prompt ${key}`,
                        idempotencyKey: `call-${key}`,
                        leaseOwner: 'w',
                        at: june,
                        leaseExpiresAt: june + 60_000,
                    })
                )
            )
            expect(attempts.filter(result => result.kind === 'reserved')).toHaveLength(2)
            expect(attempts.filter(result => result.kind === 'cap_exceeded')).toHaveLength(3)
            expect(await store.monthlyCapStatus()).toMatchObject({ count: 2, cap: 2 })

            // A retry of a reserved call finds the same fenced job, never a second one.
            const winner = attempts.find(result => result.kind === 'reserved')
            if (winner?.kind !== 'reserved' || winner.job.idempotencyKey === null)
                throw new Error('expected a reserved attempt to retry')
            const retry = await store.reserveImageJob({
                projectId,
                userId: 'ada',
                prompt: winner.job.prompt,
                idempotencyKey: winner.job.idempotencyKey,
                leaseOwner: 'w',
                at: june + 1000,
                leaseExpiresAt: june + 61_000,
            })
            expect(retry.kind).toBe('existing')
            if (retry.kind === 'existing') {
                expect(retry.job.id).toBe(winner.job.id)
                expect(retry.job.status).toBe('submitting')
                expect(retry.job.effectStartedAt).toBe(june)
            }
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('reserve fences a queued row already carrying the idempotency key', async () => {
        const { database } = await openTestDatabase()
        try {
            const { projectId } = await seed(database)
            const store = createMediaGenerationStore(database, { now: () => june })

            const queued = await store.createJob({
                projectId,
                prompt: 'queued first',
                idempotencyKey: 'call-queued',
                at: june,
            })
            const resumed = await store.reserveImageJob({
                projectId,
                userId: 'ada',
                prompt: 'queued first',
                idempotencyKey: 'call-queued',
                leaseOwner: 'w',
                at: june + 2000,
                leaseExpiresAt: june + 62_000,
            })
            expect(resumed.kind).toBe('reserved')
            if (resumed.kind === 'reserved') {
                expect(resumed.job.id).toBe(queued.id)
                expect(resumed.job.status).toBe('submitting')
                expect(resumed.job.effectStartedAt).toBe(june + 2000)
            }
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('deleting the asset of a completed job nulls the reference without throwing', async () => {
        const { database } = await openTestDatabase()
        try {
            const { projectId } = await seed(database)
            await seedAsset(database, projectId, 'asset-deleted')
            const store = createMediaGenerationStore(database, { now: () => june })

            const job = await store.createJob({ projectId, prompt: 'done then deleted', at: june })
            await store.markSubmitting({
                id: job.id,
                leaseOwner: 'w',
                at: june,
                leaseExpiresAt: june + 1000,
            })
            await store.completeJob({ id: job.id, mediaAssetId: 'asset-deleted', at: june })

            await database.sql
                .statement('delete from "media_assets" where "id" = ?1')
                .run('asset-deleted')

            const after = await store.getJob(projectId, job.id)
            expect(after?.status).toBe('completed')
            expect(after?.mediaAssetId).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('video reserve replays one queued job per idempotency key without fencing it', async () => {
        const { database } = await openTestDatabase()
        try {
            const { projectId } = await seed(database)
            const store = createMediaGenerationStore(database, { now: () => june })

            const first = await store.reserveVideoJob({
                projectId,
                userId: 'ada',
                prompt: 'a clip',
                idempotencyKey: 'call-v1',
                at: june,
            })
            expect(first.kind).toBe('reserved')
            if (first.kind !== 'reserved') throw new Error('expected reserved')
            expect(first.job).toMatchObject({
                modality: 'video',
                status: 'queued',
                effectStartedAt: null,
            })

            const retry = await store.reserveVideoJob({
                projectId,
                userId: 'ada',
                prompt: 'a clip',
                idempotencyKey: 'call-v1',
                at: june + 1000,
            })
            expect(retry.kind).toBe('existing')
            if (retry.kind === 'existing') expect(retry.job.id).toBe(first.job.id)
            expect(await store.listJobs(projectId)).toHaveLength(1)
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('video claim fences a queued row once, then refuses a live lease', async () => {
        const { database } = await openTestDatabase()
        try {
            const { projectId } = await seed(database)
            const store = createMediaGenerationStore(database, { now: () => june })
            const job = await store.createJob({
                projectId,
                prompt: 'a clip',
                modality: 'video',
                at: june,
            })

            expect(
                await store.claimVideoJob({
                    id: job.id,
                    leaseOwner: 'runner-1',
                    at: june,
                    leaseExpiresAt: june + 60_000,
                })
            ).toBe('submit')
            const fenced = await store.getJob(projectId, job.id)
            expect(fenced?.status).toBe('submitting')
            expect(fenced?.effectStartedAt).toBe(june)
            expect(fenced?.leaseOwner).toBe('runner-1')

            // A live lease cannot be taken, and claimable hides the row.
            expect(
                await store.claimVideoJob({
                    id: job.id,
                    leaseOwner: 'runner-2',
                    at: june + 1000,
                    leaseExpiresAt: june + 61_000,
                })
            ).toBeNull()
            expect(await store.claimableVideoJobs(10, june + 1000)).toEqual([])

            // An image job is never claimable as video work.
            await store.createJob({ projectId, prompt: 'a poster', at: june })
            expect(await store.claimableVideoJobs(10, june + 1000)).toEqual([])
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('a lapsed running lease is reclaimed for polling and heartbeat keeps it alive', async () => {
        const { database } = await openTestDatabase()
        try {
            const { projectId } = await seed(database)
            const store = createMediaGenerationStore(database, { now: () => june })
            const job = await store.createJob({
                projectId,
                prompt: 'a clip',
                modality: 'video',
                at: june,
            })
            await store.claimVideoJob({
                id: job.id,
                leaseOwner: 'runner-1',
                at: june,
                leaseExpiresAt: june + 1000,
            })
            await store.markRunning({ id: job.id, externalJobId: 'ext-1', at: june + 100 })

            // Heartbeat under the wrong owner, and after the lapse, cannot renew.
            expect(
                await store.heartbeatVideoJob({
                    id: job.id,
                    leaseOwner: 'runner-2',
                    at: june + 500,
                    leaseExpiresAt: june + 61_000,
                })
            ).toBe(false)
            expect(
                await store.heartbeatVideoJob({
                    id: job.id,
                    leaseOwner: 'runner-1',
                    at: june + 2000,
                    leaseExpiresAt: june + 62_000,
                })
            ).toBe(false)

            // The lapsed running row is reclaimable for polling, fence untouched.
            expect(
                await store.claimVideoJob({
                    id: job.id,
                    leaseOwner: 'runner-2',
                    at: june + 2000,
                    leaseExpiresAt: june + 62_000,
                })
            ).toBe('poll')
            const resumed = await store.getJob(projectId, job.id)
            expect(resumed?.status).toBe('running')
            expect(resumed?.effectStartedAt).toBe(june)
            expect(resumed?.leaseOwner).toBe('runner-2')

            expect(
                await store.heartbeatVideoJob({
                    id: job.id,
                    leaseOwner: 'runner-2',
                    at: june + 3000,
                    leaseExpiresAt: june + 63_000,
                })
            ).toBe(true)
            expect((await store.getJob(projectId, job.id))?.leaseExpiresAt).toBe(june + 63_000)
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('video completion and failure are fenced by lease owner', async () => {
        const { database } = await openTestDatabase()
        try {
            const { projectId } = await seed(database)
            await seedAsset(database, projectId, 'asset-video')
            const store = createMediaGenerationStore(database, { now: () => june })
            const job = await store.createJob({
                projectId,
                prompt: 'a clip',
                modality: 'video',
                at: june,
            })
            await store.claimVideoJob({
                id: job.id,
                leaseOwner: 'runner-1',
                at: june,
                leaseExpiresAt: june + 60_000,
            })

            expect(
                await store.completeVideoJob({
                    id: job.id,
                    leaseOwner: 'runner-2',
                    mediaAssetId: 'asset-video',
                    at: june + 1000,
                })
            ).toBe(false)
            expect(
                await store.failVideoJob({
                    id: job.id,
                    leaseOwner: 'runner-2',
                    errorMessage: 'superseded',
                    at: june + 1000,
                })
            ).toBe(false)
            expect((await store.getJob(projectId, job.id))?.status).toBe('submitting')

            expect(
                await store.completeVideoJob({
                    id: job.id,
                    leaseOwner: 'runner-1',
                    mediaAssetId: 'asset-video',
                    at: june + 2000,
                })
            ).toBe(true)
            const completed = await store.getJob(projectId, job.id)
            expect(completed?.status).toBe('completed')
            expect(completed?.leaseOwner).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('recovery sweep scoped to a modality leaves the other modality untouched', async () => {
        const { database } = await openTestDatabase()
        try {
            const { projectId } = await seed(database)
            const store = createMediaGenerationStore(database, { now: () => june })

            const video = await store.createJob({
                projectId,
                prompt: 'a clip',
                modality: 'video',
                at: june,
            })
            await store.markSubmitting({
                id: video.id,
                leaseOwner: 'video-runner',
                at: june,
                leaseExpiresAt: june + 1000,
            })
            const image = await store.createJob({ projectId, prompt: 'a poster', at: june })
            await store.markSubmitting({
                id: image.id,
                leaseOwner: 'image-worker',
                at: june,
                leaseExpiresAt: june + 1000,
            })

            const parked = await store.recoverInterruptedSubmissions({
                at: june + 2000,
                modality: 'video',
            })
            expect(parked).toEqual([video.id])
            expect((await store.getJob(projectId, video.id))?.status).toBe('submit_ambiguous')
            expect((await store.getJob(projectId, image.id))?.status).toBe('submitting')

            // The unscoped sweep parks the image row afterwards.
            expect(await store.recoverInterruptedSubmissions({ at: june + 2000 })).toEqual([
                image.id,
            ])
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('ambiguous park is owner-fenced and keeps the may-have-been-charged message', async () => {
        const { database } = await openTestDatabase()
        try {
            const { projectId } = await seed(database)
            const store = createMediaGenerationStore(database, { now: () => june })
            const job = await store.createJob({
                projectId,
                prompt: 'a clip',
                modality: 'video',
                at: june,
            })
            await store.claimVideoJob({
                id: job.id,
                leaseOwner: 'runner-1',
                at: june,
                leaseExpiresAt: june + 60_000,
            })

            expect(
                await store.markVideoJobSubmitAmbiguous({
                    id: job.id,
                    leaseOwner: 'runner-2',
                    at: june + 1000,
                })
            ).toBe(false)
            expect(
                await store.markVideoJobSubmitAmbiguous({
                    id: job.id,
                    leaseOwner: 'runner-1',
                    at: june + 1000,
                })
            ).toBe(true)
            const parked = await store.getJob(projectId, job.id)
            expect(parked?.status).toBe('submit_ambiguous')
            expect(parked?.errorMessage).toContain('may have been charged')
            expect(parked?.leaseOwner).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })
})
