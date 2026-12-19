import { describe, expect, it } from 'bun:test'

import { DomainInvariantError, type ChannelProfileDefinition } from '@postdot/core'

import type { DatabaseHandle } from './client'
import { createManualStore } from './manual-store'
import { spawnNextRecurrence } from './publication-recurrence-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace, workspaceOf } from './testing'
import { createWorkflowStore } from './workflow-store'

const automaticTestProfile: ChannelProfileDefinition = {
    id: 'future-provider',
    version: 1,
    profileHash: 'sha256:future-provider-profile-v1',
    schemaHash: 'sha256:future-provider-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: { body: { type: 'string', minLength: 1 } },
        required: ['body'],
        additionalProperties: false,
    },
    fieldBindings: [{ id: 'body', semantic: 'primary_text', path: '/body' }],
    capabilities: {
        revision: 'future-provider-v1',
        textFields: [
            {
                bindingId: 'body',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: 1_000_000,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: { kind: 'built_in', contractId: 'future-provider', revision: 'v1' },
}

const dayMs = 86_400_000

async function setup() {
    const database = (await openTestDatabase()).database
    const now = 1_800_000_000_000
    let currentTime = now
    let sequence = 0
    const store = createManualStore(database, {
        now: () => currentTime,
        createId: () => `generated-${++sequence}`,
    })
    const project = await store.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Evergreen Project',
        subjectId: 'user-1',
        displayName: 'Operator',
    })
    const channel = await store.createChannel({
        projectId: project.project.id,
        subjectId: 'user-1',
        name: 'Manual Destination',
    })
    if (channel === null) throw new Error('channel missing')
    const created = await store.createPost({
        projectId: project.project.id,
        subjectId: 'user-1',
        title: 'Timeless guide',
        sourceContent: {
            body: { text: 'A guide that stays true.', format: 'plain_text' },
            media: [],
        },
        publications: [
            {
                channelId: channel.id,
                targetContent: { body: 'A guide that stays true.', media: [] },
                scheduledAt: now,
            },
        ],
    })
    const publication = created?.publications[0]
    if (publication === undefined) throw new Error('publication missing')
    return {
        database,
        store,
        now,
        setTime: (value: number) => {
            currentTime = value
        },
        projectId: project.project.id,
        publication,
    }
}

async function setupAutomatic(scheduledAt: number) {
    const database = (await openTestDatabase()).database
    const now = 1_800_000_000_000
    let currentTime = now
    let sequence = 0
    const store = createManualStore(database, {
        now: () => currentTime,
        createId: () => `generated-${++sequence}`,
    })
    const project = await store.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Automatic Evergreen Project',
        subjectId: 'user-1',
        displayName: 'Operator',
    })
    const channel = await store.createChannel({
        projectId: project.project.id,
        subjectId: 'user-1',
        name: 'Automatic Destination',
        profile: automaticTestProfile,
    })
    if (channel === null) throw new Error('channel missing')
    await database.sql
        .statement(
            'insert into publishers (id, workspace_id, channel_id, kind) values (?1, ?2, ?3, ?4)'
        )
        .run(
            'publisher-auto-1',
            await workspaceOf(database, project.project.id),
            channel.id,
            'future-provider'
        )
    const created = await store.createPost({
        projectId: project.project.id,
        subjectId: 'user-1',
        title: 'Timeless guide',
        sourceContent: {
            body: { text: 'A guide that stays true.', format: 'plain_text' },
            media: [],
        },
        publications: [
            {
                channelId: channel.id,
                deliveryMode: 'automatic',
                targetContent: { body: 'A guide that stays true.' },
                scheduledAt,
            },
        ],
    })
    const publication = created?.publications[0]
    if (publication === undefined) throw new Error('publication missing')
    const workflow = createWorkflowStore(database)
    const systemActorId = (await workflow.ensureSystemActor(project.project.id, now))!
    const claim = (claimToken: string, at: number) =>
        workflow.claimNextDueJob({
            actorId: systemActorId,
            claimToken,
            now: at,
            leaseExpiresAt: at + 60_000,
        })
    return {
        database,
        store,
        workflow,
        claim,
        now,
        setTime: (value: number) => {
            currentTime = value
        },
        projectId: project.project.id,
        publication,
    }
}

async function jobRows(database: DatabaseHandle, projectId: string, publicationId: string) {
    return database.sql
        .statement<{
            readonly id: string
            readonly state: string
            readonly runAt: number
            readonly attempts: number
            readonly claimToken: string | null
        }>(
            `select id, state, run_at as runAt, attempts, claim_token as claimToken
             from jobs
             where project_id = ?1 and publication_id = ?2
             order by created_at, id`
        )
        .all(projectId, publicationId)
}

async function recurrenceRows(database: DatabaseHandle, projectId: string) {
    return database.sql
        .statement<{
            readonly id: string
            readonly state: string
            readonly scheduledAt: number | null
            readonly intervalDays: number | null
            readonly maxRuns: number | null
            readonly runCount: number
            readonly active: number
            readonly anchorAt: number | null
            readonly pausedAt: number | null
            readonly lastVariantIndex: number | null
            readonly targetRevisionId: string | null
        }>(
            `select id, state, scheduled_at as scheduledAt,
                    recurrence_interval_days as intervalDays,
                    recurrence_max_runs as maxRuns,
                    recurrence_run_count as runCount,
                    recurrence_active as active,
                    recurrence_anchor_at as anchorAt,
                    recurrence_paused_at as pausedAt,
                    recurrence_last_variant_index as lastVariantIndex,
                    target_revision_id as targetRevisionId
             from publications
             where project_id = ?1
             order by created_at, id`
        )
        .all(projectId)
}

describe('publication recurrence', () => {
    it('spawns the next occurrence when a recurring manual publication is published', async () => {
        const { database, store, now, projectId, publication } = await setup()
        try {
            const enabled = await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 14,
                maxRuns: null,
            })
            expect(enabled?.recurrence).toEqual({
                cadence: { kind: 'interval', intervalDays: 14 },
                maxRuns: null,
                endsAt: null,
                paused: false,
                variants: [],
                rotation: 'ordered',
                runCount: 0,
                active: true,
            })

            const published = await store.publishManualPublication({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                externalId: 'manual-1',
            })
            expect(published?.state).toBe('published')

            const rows = await recurrenceRows(database, projectId)
            expect(rows).toHaveLength(2)
            const source = rows.find(row => row.id === publication.id)!
            const next = rows.find(row => row.id !== publication.id)!
            expect(source.active).toBe(0)
            expect(next).toMatchObject({
                state: 'scheduled',
                scheduledAt: now + 14 * dayMs,
                intervalDays: 14,
                maxRuns: null,
                runCount: 1,
                active: 1,
            })
            expect(next.targetRevisionId).not.toBe(source.targetRevisionId)
            expect(next.targetRevisionId).not.toBeNull()

            const due = await store.listDueManualPublications(projectId, 'user-1', now + 14 * dayMs)
            expect(due?.map(item => item.id)).toEqual([next.id])
            expect(due?.[0]?.targetContent).toEqual({
                body: 'A guide that stays true.',
                media: [],
            })

            // A completion retry cannot spawn a second successor.
            expect(
                await store.publishManualPublication({
                    projectId,
                    publicationId: publication.id,
                    subjectId: 'user-1',
                })
            ).toBeNull()
            expect(await recurrenceRows(database, projectId)).toHaveLength(2)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('claims the spawn exactly once when completion is retried directly', async () => {
        const { database, store, now, projectId, publication } = await setup()
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 30,
            })
            await database.sql
                .statement(
                    `update publications
                     set state = 'published', published_at = ?1, published_by_actor_id = ?2
                     where id = ?3`
                )
                .run(
                    now,
                    (await database.sql
                        .statement<{ readonly id: string }>(
                            'select created_by_actor_id as id from publications where id = ?1'
                        )
                        .get(publication.id))!.id,
                    publication.id
                )

            let sequence = 0
            const spawn = () =>
                database.sql.transaction(async () =>
                    spawnNextRecurrence(database, {
                        projectId,
                        publicationId: publication.id,
                        publishedAt: now,
                        createId: () => `spawn-${++sequence}`,
                    })
                )
            const first = await spawn()
            const second = await spawn()
            expect(first).not.toBeNull()
            expect(second).toBeNull()
            const rows = await recurrenceRows(database, projectId)
            expect(rows).toHaveLength(2)
            expect(rows.find(row => row.id === publication.id)?.active).toBe(0)
            expect(rows.find(row => row.id === first)?.scheduledAt).toBe(now + 30 * dayMs)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('keeps following occurrences on the original cadence after an occurrence-only move', async () => {
        const { database, store, now, projectId, publication } = await setup()
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 14,
                maxRuns: null,
            })
            // Move this occurrence two days later, choosing occurrence-only:
            // the anchor pins the chain to the original scheduled time.
            const movedAt = now + 2 * dayMs
            const moved = await store.reschedulePublications({
                projectId,
                subjectId: 'user-1',
                publicationIds: [publication.id],
                scheduledAt: movedAt,
                recurrenceScope: 'occurrence',
            })
            expect(moved![0]!.scheduledAt).toBe(movedAt)
            const anchored = (await recurrenceRows(database, projectId)).find(
                row => row.id === publication.id
            )!
            expect(anchored.anchorAt).toBe(now)

            // Publishing at the moved time spawns the successor from the anchor,
            // not from the actual publish time.
            await database.sql
                .statement(
                    `update publications
                     set state = 'published', published_at = ?1, published_by_actor_id = ?2
                     where id = ?3`
                )
                .run(
                    movedAt,
                    (await database.sql
                        .statement<{ readonly id: string }>(
                            'select created_by_actor_id as id from publications where id = ?1'
                        )
                        .get(publication.id))!.id,
                    publication.id
                )
            let sequence = 0
            const spawned = await database.sql.transaction(async () =>
                spawnNextRecurrence(database, {
                    projectId,
                    publicationId: publication.id,
                    publishedAt: movedAt,
                    createId: () => `spawn-${++sequence}`,
                })
            )
            expect(spawned).not.toBeNull()
            const rows = await recurrenceRows(database, projectId)
            const next = rows.find(row => row.id === spawned)!
            expect(next.scheduledAt).toBe(now + 14 * dayMs)
            expect(next.anchorAt).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('clears the anchor when a following-occurrences move undoes the anchor', async () => {
        const { database, store, now, projectId, publication } = await setup()
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 14,
                maxRuns: null,
            })
            await store.reschedulePublications({
                projectId,
                subjectId: 'user-1',
                publicationIds: [publication.id],
                scheduledAt: now + 2 * dayMs,
                recurrenceScope: 'occurrence',
            })
            expect(
                (await recurrenceRows(database, projectId)).find(row => row.id === publication.id)
                    ?.anchorAt
            ).toBe(now)
            await store.reschedulePublications({
                projectId,
                subjectId: 'user-1',
                publicationIds: [publication.id],
                scheduledAt: now + dayMs,
                recurrenceScope: 'following',
            })
            expect(
                (await recurrenceRows(database, projectId)).find(row => row.id === publication.id)
                    ?.anchorAt
            ).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('stops spawning when the chain reaches maxRuns total occurrences', async () => {
        const { database, store, projectId, publication } = await setup()
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 7,
                maxRuns: 2,
            })
            await store.publishManualPublication({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
            })
            const rows = await recurrenceRows(database, projectId)
            expect(rows).toHaveLength(2)
            const next = rows.find(row => row.id !== publication.id)!

            // Editing a spawned occurrence preserves runCount and rejects lowering maxRuns below completed runs.
            await expect(
                store.setPublicationRecurrence({
                    projectId,
                    publicationId: next.id,
                    subjectId: 'user-1',
                    enabled: true,
                    intervalDays: 14,
                    maxRuns: 1,
                })
            ).rejects.toThrow(/already completed/)
            const updatedNext = await store.setPublicationRecurrence({
                projectId,
                publicationId: next.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 14,
                maxRuns: 2,
            })
            expect(updatedNext?.recurrence).toEqual({
                cadence: { kind: 'interval', intervalDays: 14 },
                maxRuns: 2,
                endsAt: null,
                paused: false,
                variants: [],
                rotation: 'ordered',
                runCount: 1,
                active: true,
            })

            await store.publishManualPublication({
                projectId,
                publicationId: next.id,
                subjectId: 'user-1',
            })
            expect(await recurrenceRows(database, projectId)).toHaveLength(2)
            const second = (await recurrenceRows(database, projectId)).find(
                row => row.id === next.id
            )!
            expect(second.active).toBe(0)
            expect(second.runCount).toBe(1)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('does not spawn after recurrence is disabled', async () => {
        const { database, store, projectId, publication } = await setup()
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 14,
            })
            const disabled = await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: false,
            })
            expect(disabled?.recurrence).toBeNull()
            await store.publishManualPublication({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
            })
            expect(await recurrenceRows(database, projectId)).toHaveLength(1)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('refuses unknown actors and publications, and invalid rules', async () => {
        const { database, store, projectId, publication } = await setup()
        try {
            expect(
                await store.setPublicationRecurrence({
                    projectId,
                    publicationId: publication.id,
                    subjectId: 'no-such-user',
                    enabled: true,
                    intervalDays: 14,
                })
            ).toBeNull()
            expect(
                await store.setPublicationRecurrence({
                    projectId,
                    publicationId: 'no-such-publication',
                    subjectId: 'user-1',
                    enabled: true,
                    intervalDays: 14,
                })
            ).toBeNull()
            await expect(
                store.setPublicationRecurrence({
                    projectId,
                    publicationId: publication.id,
                    subjectId: 'user-1',
                    enabled: true,
                    intervalDays: 3,
                })
            ).rejects.toMatchObject({ code: 'invalid_input' })
            await expect(
                store.setPublicationRecurrence({
                    projectId,
                    publicationId: publication.id,
                    subjectId: 'user-1',
                    enabled: true,
                })
            ).rejects.toMatchObject({ code: 'invalid_input' })

            await store.publishManualPublication({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
            })
            await expect(
                store.setPublicationRecurrence({
                    projectId,
                    publicationId: publication.id,
                    subjectId: 'user-1',
                    enabled: true,
                    intervalDays: 14,
                })
            ).rejects.toBeInstanceOf(DomainInvariantError)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('a paused occurrence is not due, and resuming recomputes its time from the cadence', async () => {
        const { database, store, now, setTime, projectId, publication } = await setup()
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 14,
            })

            const paused = await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                paused: true,
            })
            expect(paused?.recurrence?.paused).toBe(true)
            expect(
                await store.listDueManualPublications(projectId, 'user-1', now + 30 * dayMs)
            ).toEqual([])

            // Resume thirty days later: the fourteen and twenty-eight day
            // slots passed while paused, so the first cadence point after
            // the resume time is forty-two days after the original slot.
            setTime(now + 30 * dayMs)
            const resumed = await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                paused: false,
            })
            expect(resumed?.recurrence?.paused).toBe(false)
            expect(resumed?.scheduledAt).toBe(now + 42 * dayMs)
            expect(
                await store.listDueManualPublications(projectId, 'user-1', now + 42 * dayMs - 1)
            ).toEqual([])
            const due = await store.listDueManualPublications(projectId, 'user-1', now + 42 * dayMs)
            expect(due).not.toBeNull()
            expect(due!.map(item => item.id)).toEqual([publication.id])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('endsAt stops the chain before maxRuns would', async () => {
        const { database, store, now, projectId, publication } = await setup()
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 7,
                maxRuns: 10,
                endsAt: now + 3 * dayMs,
            })

            const published = await store.publishManualPublication({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
            })
            expect(published?.state).toBe('published')
            expect(published?.publishedAt).toBe(now)
            // The first successor would land after endsAt, so the chain stops
            // even though maxRuns would allow nine more occurrences.
            expect(
                await store.listDueManualPublications(projectId, 'user-1', now + 30 * dayMs)
            ).toEqual([])
            const rows = await recurrenceRows(database, projectId)
            expect(rows).toHaveLength(1)
            expect(rows.find(row => row.id === publication.id)?.active).toBe(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('a weekday cadence spawns the next weekday slot in the project zone', async () => {
        const { database, store, projectId, publication } = await setup()
        try {
            // `now` is Friday 2027-01-15 08:00 UTC; the seeded project zone is UTC.
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                cadence: { kind: 'weekday', weekday: 1, time: '09:00' },
            })

            await store.publishManualPublication({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
            })
            expect(
                await store.listDueManualPublications(
                    projectId,
                    'user-1',
                    Date.UTC(2027, 0, 18, 8, 59)
                )
            ).toEqual([])
            const due = await store.listDueManualPublications(
                projectId,
                'user-1',
                Date.UTC(2027, 0, 18, 9, 0)
            )
            expect(due).toEqual([
                expect.objectContaining({ scheduledAt: Date.UTC(2027, 0, 18, 9, 0) }),
            ])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('ordered variants rotate the successor text and wrap around', async () => {
        const { database, store, now, setTime, projectId, publication } = await setup()
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 7,
                variants: [
                    'A guide that stays true.',
                    'Second version of the guide.',
                    'Third version of the guide.',
                ],
                rotation: 'ordered',
            })

            await store.publishManualPublication({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
            })
            expect(
                await store.listDueManualPublications(projectId, 'user-1', now + 7 * dayMs - 1)
            ).toEqual([])
            let due = await store.listDueManualPublications(projectId, 'user-1', now + 7 * dayMs)
            expect(due).not.toBeNull()
            expect(due![0]?.scheduledAt).toBe(now + 7 * dayMs)
            expect(due![0]?.targetContent).toEqual({
                body: 'Second version of the guide.',
                media: [],
            })

            setTime(now + 7 * dayMs)
            await store.publishManualPublication({
                projectId,
                publicationId: due![0]!.id,
                subjectId: 'user-1',
            })
            due = await store.listDueManualPublications(projectId, 'user-1', now + 14 * dayMs)
            expect(due).not.toBeNull()
            expect(due![0]?.scheduledAt).toBe(now + 14 * dayMs)
            expect(due![0]?.targetContent).toEqual({
                body: 'Third version of the guide.',
                media: [],
            })

            setTime(now + 14 * dayMs)
            await store.publishManualPublication({
                projectId,
                publicationId: due![0]!.id,
                subjectId: 'user-1',
            })
            due = await store.listDueManualPublications(projectId, 'user-1', now + 21 * dayMs)
            expect(due).not.toBeNull()
            expect(due![0]?.scheduledAt).toBe(now + 21 * dayMs)
            expect(due![0]?.targetContent).toEqual({
                body: 'A guide that stays true.',
                media: [],
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('automatic resume moves the pending job with the publication and the worker claims only at the new slot', async () => {
        const { database, store, claim, now, setTime, projectId, publication } =
            await setupAutomatic(1_800_000_000_000)
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 14,
            })
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                paused: true,
            })
            setTime(now + 30 * dayMs)
            // While paused the worker must not claim the overdue job.
            expect(await claim('paused-claim', now + 30 * dayMs)).toBeNull()

            const resumed = await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                paused: false,
            })
            expect(resumed?.scheduledAt).toBe(now + 42 * dayMs)
            const jobs = await jobRows(database, projectId, publication.id)
            expect(jobs).toHaveLength(1)
            expect(jobs[0]).toMatchObject({ state: 'pending', runAt: now + 42 * dayMs })

            expect(await claim('early-claim', now + 42 * dayMs - 1)).toBeNull()
            const claimed = await claim('claim-a', now + 42 * dayMs)
            expect(claimed).toMatchObject({
                publicationId: publication.id,
                runAt: now + 42 * dayMs,
                state: 'running',
                attempts: 1,
            })
            // A second worker cannot claim the same delivery.
            expect(await claim('claim-b', now + 42 * dayMs)).toBeNull()
            expect(await jobRows(database, projectId, publication.id)).toEqual([
                expect.objectContaining({
                    state: 'running',
                    attempts: 1,
                    claimToken: 'claim-a',
                }),
            ])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('resumes a weekly automatic delivery in the project zone across the spring gap', async () => {
        const { database, store, claim, setTime, projectId, publication } = await setupAutomatic(
            Date.UTC(2027, 2, 7, 7, 30)
        )
        try {
            await database.sql
                .statement("update projects set time_zone = 'America/New_York' where id = ?1")
                .run(projectId)
            const target = {
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
            }
            await store.setPublicationRecurrence({
                ...target,
                cadence: { kind: 'weekday', weekday: 0, time: '02:30' },
                paused: true,
            })
            setTime(Date.UTC(2027, 2, 13, 12))
            const resumed = await store.setPublicationRecurrence({ ...target, paused: false })
            // New York skips 02:30 on March 14. The worker must wait until 03:30 local.
            const slot = Date.UTC(2027, 2, 14, 7, 30)
            expect(resumed?.scheduledAt).toBe(slot)
            expect(await claim('early', slot - 1)).toBeNull()
            expect(await claim('on-time', slot)).toMatchObject({
                publicationId: publication.id,
                runAt: slot,
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('automatic resume preserves a still-future slot', async () => {
        const { database, store, claim, now, setTime, projectId, publication } =
            await setupAutomatic(1_800_000_000_000 + 10 * dayMs)
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 14,
            })
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                paused: true,
            })
            setTime(now + dayMs)
            const resumed = await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                paused: false,
            })
            expect(resumed?.scheduledAt).toBe(now + 10 * dayMs)
            expect(await jobRows(database, projectId, publication.id)).toEqual([
                expect.objectContaining({ state: 'pending', runAt: now + 10 * dayMs }),
            ])
            expect(await claim('early-claim', now + 10 * dayMs - 1)).toBeNull()
            expect(await claim('claim-a', now + 10 * dayMs)).toMatchObject({
                publicationId: publication.id,
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('resuming with no slot left before endsAt is rejected and leaves the occurrence paused', async () => {
        const { database, store, claim, now, setTime, projectId, publication } =
            await setupAutomatic(1_800_000_000_000)
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 14,
                endsAt: now + 20 * dayMs,
            })
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                paused: true,
            })
            setTime(now + 15 * dayMs)
            await expect(
                store.setPublicationRecurrence({
                    projectId,
                    publicationId: publication.id,
                    subjectId: 'user-1',
                    enabled: true,
                    paused: false,
                })
            ).rejects.toMatchObject({ code: 'invalid_input' })

            const row = (await recurrenceRows(database, projectId)).find(
                item => item.id === publication.id
            )!
            expect(row.pausedAt).not.toBeNull()
            expect(row.scheduledAt).toBe(now)
            expect(await jobRows(database, projectId, publication.id)).toEqual([
                expect.objectContaining({ state: 'pending', runAt: now }),
            ])
            expect(await claim('stale-claim', now + 15 * dayMs)).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('the last allowed occurrence resumes to the next slot instead of delivering stale', async () => {
        const { database, store, claim, now, setTime, projectId, publication } =
            await setupAutomatic(1_800_000_000_000)
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 7,
                maxRuns: 2,
            })
            await database.sql
                .statement(
                    `update publications
                     set state = 'published', published_at = ?1, published_by_actor_id = ?2
                     where project_id = ?3 and id = ?4`
                )
                .run(
                    now,
                    (await database.sql
                        .statement<{ readonly id: string }>(
                            'select created_by_actor_id as id from publications where project_id = ?1 and id = ?2'
                        )
                        .get(projectId, publication.id))!.id,
                    projectId,
                    publication.id
                )
            let sequence = 0
            const spawnedId = await database.sql.transaction(async () =>
                spawnNextRecurrence(database, {
                    projectId,
                    publicationId: publication.id,
                    publishedAt: now,
                    createId: () => `spawn-${++sequence}`,
                })
            )
            expect(spawnedId).not.toBeNull()
            await store.setPublicationRecurrence({
                projectId,
                publicationId: spawnedId!,
                subjectId: 'user-1',
                enabled: true,
                paused: true,
            })
            setTime(now + 10 * dayMs)
            const resumed = await store.setPublicationRecurrence({
                projectId,
                publicationId: spawnedId!,
                subjectId: 'user-1',
                enabled: true,
                paused: false,
            })
            expect(resumed?.scheduledAt).toBe(now + 14 * dayMs)
            expect(await jobRows(database, projectId, spawnedId!)).toEqual([
                expect.objectContaining({ state: 'pending', runAt: now + 14 * dayMs }),
            ])
            expect(await claim('early-claim', now + 14 * dayMs - 1)).toBeNull()
            expect(await claim('claim-a', now + 14 * dayMs)).toMatchObject({
                publicationId: spawnedId,
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('pausing during a worker claim is rejected and the claimed delivery completes once', async () => {
        const { database, store, workflow, claim, now, projectId, publication } =
            await setupAutomatic(1_800_000_000_000)
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 7,
            })
            const claimed = await claim('claim-1', now)
            expect(claimed).toMatchObject({ publicationId: publication.id, state: 'running' })
            const jobId = claimed!.id

            await expect(
                store.setPublicationRecurrence({
                    projectId,
                    publicationId: publication.id,
                    subjectId: 'user-1',
                    enabled: true,
                    paused: true,
                })
            ).rejects.toMatchObject({ code: 'invalid_transition' })
            const row = (await recurrenceRows(database, projectId)).find(
                item => item.id === publication.id
            )!
            expect(row.pausedAt).toBeNull()
            expect(await jobRows(database, projectId, publication.id)).toEqual([
                expect.objectContaining({ state: 'running', claimToken: 'claim-1', attempts: 1 }),
            ])

            expect(await workflow.startExternalEffect(jobId, 'claim-1', now + 1)).toBe(true)
            await expect(
                store.setPublicationRecurrence({
                    projectId,
                    publicationId: publication.id,
                    subjectId: 'user-1',
                    enabled: true,
                    paused: true,
                })
            ).rejects.toMatchObject({ code: 'invalid_transition' })

            expect(
                await workflow.completeExternalEffect({
                    jobId,
                    claimToken: 'claim-1',
                    completedAt: now + 2,
                    outcome: { type: 'published', externalId: 'remote-1' },
                })
            ).toBe('published')
            expect(
                await workflow.completeExternalEffect({
                    jobId,
                    claimToken: 'claim-1',
                    completedAt: now + 3,
                    outcome: { type: 'published' },
                })
            ).toBeNull()
            const rows = await recurrenceRows(database, projectId)
            expect(rows).toHaveLength(2)
            expect(rows.find(item => item.id === publication.id)?.active).toBe(0)
            expect(rows.find(item => item.id !== publication.id)?.runCount).toBe(1)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('does not advance the variant index when the successor text was not replaced', async () => {
        const { database, store, now, projectId, publication } = await setup()
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 7,
                variants: [
                    'A guide that stays true.',
                    'Second version of the guide.',
                    'Third version of the guide.',
                ],
                rotation: 'ordered',
            })
            // Diverge the target revision so the picked variant text occurs
            // nowhere in it: spawning must not record the variant as used.
            await database.sql
                .statement(
                    `update publication_target_revisions
                     set content_json = ?1
                     where project_id = ?2 and id = ?3`
                )
                .run(
                    JSON.stringify({ body: 'Unrelated target text.', media: [] }),
                    projectId,
                    publication.targetRevisionId
                )
            await store.publishManualPublication({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
            })
            const rows = await recurrenceRows(database, projectId)
            expect(rows).toHaveLength(2)
            const next = rows.find(row => row.id !== publication.id)!
            expect(next.lastVariantIndex).toBeNull()
            const due = await store.listDueManualPublications(projectId, 'user-1', now + 7 * dayMs)
            expect(due?.[0]?.targetContent).toEqual({
                body: 'Unrelated target text.',
                media: [],
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('a paused past-due manual occurrence never wakes the scheduler and other due rows stay visible', async () => {
        const { database, store, now, projectId, publication } = await setup()
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 14,
                paused: true,
            })
            const secondChannel = await store.createChannel({
                projectId,
                subjectId: 'user-1',
                name: 'Second manual destination',
            })
            if (secondChannel === null) throw new Error('channel missing')
            const secondCreated = await store.createPost({
                projectId,
                subjectId: 'user-1',
                title: 'Second guide',
                sourceContent: {
                    body: { text: 'Another guide.', format: 'plain_text' },
                    media: [],
                },
                publications: [
                    {
                        channelId: secondChannel.id,
                        targetContent: { body: 'Another guide.', media: [] },
                        scheduledAt: now + 60_000,
                    },
                ],
            })
            const second = secondCreated?.publications[0]
            if (second === undefined) throw new Error('second publication missing')
            expect(second.state).toBe('scheduled')

            const workflow = createWorkflowStore(database)
            // The paused occurrence is due at `now`; the scheduler must be
            // pointed at the unpaused row instead of waking at `now` forever.
            expect(await workflow.getNextDueManualPublicationAt()).toBe(now + 60_000)
            expect(
                await workflow.recordDueManualPublications({ projectId, now: now + 60_000 })
            ).toBe(1)
            expect(await workflow.getNextDueManualPublicationAt()).toBeNull()
            const due = await store.listDueManualPublications(projectId, 'user-1', now + 60_000)
            expect(due?.map(item => item.id)).toEqual([second.id])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('disabling recurrence on a paused past-due automatic occurrence is rejected and releases nothing', async () => {
        const { database, store, claim, now, setTime, projectId, publication } =
            await setupAutomatic(1_800_000_000_000)
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 14,
            })
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                paused: true,
            })
            setTime(now + 30 * dayMs)

            const error = await store
                .setPublicationRecurrence({
                    projectId,
                    publicationId: publication.id,
                    subjectId: 'user-1',
                    enabled: false,
                })
                .catch((caught: unknown) => caught)
            expect(error).toBeInstanceOf(DomainInvariantError)
            expect((error as DomainInvariantError).code).toBe('invalid_transition')
            expect((error as DomainInvariantError).message).toMatch(/resume/i)
            expect((error as DomainInvariantError).message).toMatch(/cancel/i)

            // Recurrence, pause, schedule and job are all untouched, and the
            // stale slot cannot be claimed.
            const row = (await recurrenceRows(database, projectId)).find(
                item => item.id === publication.id
            )!
            expect(row.pausedAt).not.toBeNull()
            expect(row.scheduledAt).toBe(now)
            expect(row.active).toBe(1)
            expect(row.intervalDays).toBe(14)
            expect(await jobRows(database, projectId, publication.id)).toEqual([
                expect.objectContaining({ state: 'pending', runAt: now }),
            ])
            expect(await claim('past-claim', now + 30 * dayMs)).toBeNull()

            // Cancelling the occurrence is the supported way to stop its
            // delivery, so the rejection does not trap it.
            const cancelled = await store.cancelPublications({
                projectId,
                publicationIds: [publication.id],
                subjectId: 'user-1',
            })
            expect(cancelled?.[0]?.state).toBe('cancelled')
            expect(await jobRows(database, projectId, publication.id)).toEqual([
                expect.objectContaining({ state: 'cancelled' }),
            ])
            expect(await claim('after-cancel-claim', now + 30 * dayMs)).toBeNull()

            // A terminal occurrence may still have its recurrence cleared.
            const disabled = await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: false,
            })
            expect(disabled?.state).toBe('cancelled')
            expect(disabled?.recurrence).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('disabling recurrence on a paused future automatic occurrence is rejected until resumed', async () => {
        const { database, store, claim, now, setTime, projectId, publication } =
            await setupAutomatic(1_800_000_000_000 + 10 * dayMs)
        try {
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 14,
            })
            await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                paused: true,
            })
            setTime(now + dayMs)

            await expect(
                store.setPublicationRecurrence({
                    projectId,
                    publicationId: publication.id,
                    subjectId: 'user-1',
                    enabled: false,
                })
            ).rejects.toMatchObject({ code: 'invalid_transition' })

            const row = (await recurrenceRows(database, projectId)).find(
                item => item.id === publication.id
            )!
            expect(row.pausedAt).not.toBeNull()
            expect(row.scheduledAt).toBe(now + 10 * dayMs)
            expect(row.active).toBe(1)
            expect(await jobRows(database, projectId, publication.id)).toEqual([
                expect.objectContaining({ state: 'pending', runAt: now + 10 * dayMs }),
            ])
            // Still paused at its slot: nothing is delivered.
            expect(await claim('paused-claim', now + 10 * dayMs)).toBeNull()

            // Resuming preserves the still-future slot; disabling afterwards
            // keeps the single delivery and stops the chain.
            const resumed = await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: true,
                paused: false,
            })
            expect(resumed?.scheduledAt).toBe(now + 10 * dayMs)
            const disabled = await store.setPublicationRecurrence({
                projectId,
                publicationId: publication.id,
                subjectId: 'user-1',
                enabled: false,
            })
            expect(disabled?.recurrence).toBeNull()
            expect(await claim('early-claim', now + 10 * dayMs - 1)).toBeNull()
            expect(await claim('on-time-claim', now + 10 * dayMs)).toMatchObject({
                publicationId: publication.id,
                runAt: now + 10 * dayMs,
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('disabling recurrence on a paused draft clears it because a draft delivers nothing', async () => {
        const { database, store, projectId } = await setup()
        try {
            const channel = await store.createChannel({
                projectId,
                subjectId: 'user-1',
                name: 'Draft destination',
            })
            if (channel === null) throw new Error('channel missing')
            const created = await store.createPost({
                projectId,
                subjectId: 'user-1',
                title: 'Unsent draft',
                sourceContent: {
                    body: { text: 'Draft body.', format: 'plain_text' },
                    media: [],
                },
                publications: [
                    {
                        channelId: channel.id,
                        targetContent: { body: 'Draft body.', media: [] },
                    },
                ],
            })
            const draft = created?.publications[0]
            if (draft === undefined) throw new Error('draft missing')
            expect(draft.state).toBe('draft')

            const paused = await store.setPublicationRecurrence({
                projectId,
                publicationId: draft.id,
                subjectId: 'user-1',
                enabled: true,
                intervalDays: 14,
                paused: true,
            })
            expect(paused?.recurrence?.paused).toBe(true)

            const disabled = await store.setPublicationRecurrence({
                projectId,
                publicationId: draft.id,
                subjectId: 'user-1',
                enabled: false,
            })
            expect(disabled?.recurrence).toBeNull()
            const row = (await recurrenceRows(database, projectId)).find(
                item => item.id === draft.id
            )!
            expect(row.state).toBe('draft')
            expect(row.pausedAt).toBeNull()
            expect(row.active).toBe(0)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
