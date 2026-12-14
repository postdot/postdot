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
    let sequence = 0
    const store = createManualStore(database, {
        now: () => now,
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
    return { database, store, now, projectId: project.project.id, publication }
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
            readonly targetRevisionId: string | null
        }>(
            `select id, state, scheduled_at as scheduledAt,
                    recurrence_interval_days as intervalDays,
                    recurrence_max_runs as maxRuns,
                    recurrence_run_count as runCount,
                    recurrence_active as active,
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
                intervalDays: 14,
                maxRuns: null,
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
                intervalDays: 14,
                maxRuns: 2,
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
})
