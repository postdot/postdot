import { describe, expect, it } from 'bun:test'

import { DomainInvariantError } from '@postdot/core'

import type { DatabaseHandle } from './client'
import { createManualStore } from './manual-store'
import { spawnNextRecurrence } from './publication-recurrence-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'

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
            readonly targetRevisionId: string | null
        }>(
            `select id, state, scheduled_at as scheduledAt,
                    recurrence_interval_days as intervalDays,
                    recurrence_max_runs as maxRuns,
                    recurrence_run_count as runCount,
                    recurrence_active as active,
                    recurrence_anchor_at as anchorAt,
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
})
