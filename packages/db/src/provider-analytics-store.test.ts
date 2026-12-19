import { describe, expect, it } from 'bun:test'

import { createManualStore } from './manual-store'
import { createProviderAnalyticsStore } from './provider-analytics-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'

const now = 1_800_000_000_000
const did = 'did:plc:provider-analytics'

type TestDatabase = Awaited<ReturnType<typeof openTestDatabase>>['database']

/** A live owner grant for the subject, the row the analytics stores admit on. */
async function grantProjectAccess(
    database: TestDatabase,
    projectId: string,
    userId: string
): Promise<void> {
    await database.sql
        .statement(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values (?1, ?2, ?3, 1, ?4, ?4) on conflict do nothing`
        )
        .run(userId, `Member ${userId}`, `${userId}@postdot.local`, now)
    await database.sql
        .statement(
            `insert into project_user_grants (id, project_id, user_id, role, created_at, updated_at)
             values (?1, ?2, ?3, 'owner', ?4, ?4)`
        )
        .run(`grant-${projectId}-${userId}`, projectId, userId, now)
}

function observation(
    projectId: string,
    fetchedAt: number,
    value: number | null = 0,
    availability: 'measured' | 'not_reported' | 'partial_response' = value === null
        ? 'not_reported'
        : 'measured'
) {
    return {
        projectId,
        provider: 'bluesky',
        subjectType: 'account' as const,
        providerSubjectId: did,
        providerSubjectLabel: 'analytics.test',
        providerContentRevisionId: null,
        postdotEntityType: 'channel' as const,
        postdotEntityId: 'channel-1',
        metricName: 'followersCount',
        value,
        unit: 'count',
        aggregation: 'cumulative_snapshot',
        reportingPeriodStart: null,
        reportingPeriodEnd: null,
        observedAt: null,
        fetchedAt,
        availability,
        freshness: 'unknown' as const,
        provenance: 'bluesky.public-api.v1',
    }
}

describe('provider analytics store', () => {
    it('records immutable snapshots, deduplicates a repeated fetch, and isolates projects', async () => {
        const database = (await openTestDatabase()).database
        try {
            const manual = createManualStore(database, { now: () => now })
            const first = await manual.createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'First analytics project',
                subjectId: 'user-1',
                displayName: 'First operator',
            })
            const second = await manual.createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Second analytics project',
                subjectId: 'user-2',
                displayName: 'Second operator',
            })
            await grantProjectAccess(database, first.project.id, 'user-1')
            await grantProjectAccess(database, second.project.id, 'user-2')
            const store = createProviderAnalyticsStore(database, {
                createId: (() => {
                    let sequence = 0
                    return () => 'observation-' + ++sequence
                })(),
            })

            const firstFetch = await store.recordObservations({
                projectId: first.project.id,
                subjectId: 'user-1',
                observations: [observation(first.project.id, now, 0)],
            })
            const duplicateFetch = await store.recordObservations({
                projectId: first.project.id,
                subjectId: 'user-1',
                observations: [observation(first.project.id, now, 0)],
            })
            const secondSnapshot = await store.recordObservations({
                projectId: first.project.id,
                subjectId: 'user-1',
                observations: [observation(first.project.id, now + 1_000, null)],
            })
            const partialSnapshot = await store.recordObservations({
                projectId: first.project.id,
                subjectId: 'user-1',
                observations: [
                    observation(first.project.id, now + 2_000, null, 'partial_response'),
                ],
            })

            expect(firstFetch).toMatchObject({ inserted: 1, duplicates: 0 })
            expect(duplicateFetch).toMatchObject({ inserted: 0, duplicates: 1 })
            expect(secondSnapshot).toMatchObject({ inserted: 1, duplicates: 0 })
            expect(secondSnapshot?.observations[0]).toMatchObject({
                value: null,
                availability: 'not_reported',
                fetchedAt: now + 1_000,
            })
            expect(partialSnapshot).toMatchObject({ inserted: 1, duplicates: 0 })
            expect(partialSnapshot?.observations[0]).toMatchObject({
                availability: 'partial_response',
                value: null,
                fetchedAt: now + 2_000,
            })

            const listed = await store.listObservations({
                projectId: first.project.id,
                subjectId: 'user-1',
                provider: 'bluesky',
            })
            expect(listed?.observations).toHaveLength(3)
            const withinPeriod = await store.listObservations({
                projectId: first.project.id,
                subjectId: 'user-1',
                provider: 'bluesky',
                from: now + 1_000,
                to: now + 2_000,
            })
            expect(withinPeriod?.observations.map(item => item.fetchedAt)).toEqual([now + 1_000])

            expect(listed?.observations.map(item => item.fetchedAt)).toEqual([
                now + 2_000,
                now + 1_000,
                now,
            ])
            expect(
                await store.listObservations({
                    projectId: first.project.id,
                    subjectId: 'user-2',
                    provider: 'bluesky',
                })
            ).toBeNull()
            expect(
                await store.listObservations({
                    projectId: second.project.id,
                    subjectId: 'user-2',
                    provider: 'bluesky',
                })
            ).toMatchObject({ observations: [] })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('reads latest metrics before applying the cap and isolates selected publication histories', async () => {
        const database = (await openTestDatabase()).database
        try {
            const manual = createManualStore(database, { now: () => now })
            const { project } = await manual.createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Latest reports',
                subjectId: 'user-1',
                displayName: 'Operator',
            })
            const foreign = await manual.createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Other project',
                subjectId: 'user-2',
                displayName: 'Other operator',
            })
            await grantProjectAccess(database, project.id, 'user-1')
            await grantProjectAccess(database, foreign.project.id, 'user-2')
            let sequence = 0
            const store = createProviderAnalyticsStore(database, {
                createId: () => 'row-' + String(++sequence).padStart(6, '0'),
            })
            const content = (
                publicationId: string,
                fetchedAt: number,
                value: number | null = 0
            ) => ({
                ...observation(project.id, fetchedAt, value),
                subjectType: 'content' as const,
                postdotEntityType: 'publication' as const,
                postdotEntityId: publicationId,
                providerSubjectId: 'at://did:plc:report/app.bsky.feed.post/' + publicationId,
                metricName: 'likeCount',
            })
            await store.recordObservations({
                projectId: project.id,
                subjectId: 'user-1',
                observations: [
                    content('older-publication', now, 0),
                    ...Array.from({ length: 510 }, (_, i) =>
                        content('busy-publication', now + i + 1, i)
                    ),
                ],
            })
            await store.recordObservations({
                projectId: project.id,
                subjectId: 'user-1',
                observations: [
                    content('busy-publication', now + 1000, null),
                    {
                        ...content('busy-publication', now + 1000, 5),
                        providerSubjectId: 'replacement-identity',
                    },
                ],
            })
            const input = {
                projectId: project.id,
                subjectId: 'user-1',
                provider: 'bluesky',
                publicationIds: ['older-publication', 'busy-publication'],
            }
            const result = await store.listLatestContentObservations(input)
            expect(result?.hasMore).toBe(false)
            expect(result?.observations).toHaveLength(2)
            expect(
                result?.observations.find(row => row.postdotEntityId === 'older-publication')?.value
            ).toBe(0)
            expect(
                result?.observations.find(row => row.postdotEntityId === 'busy-publication')?.value
            ).toBe(5)
            await store.recordObservations({
                projectId: project.id,
                subjectId: 'user-1',
                observations: [content('busy-publication', now + 2000, null)],
            })
            expect(
                (await store.listLatestContentObservations(input))?.observations[0]
            ).toMatchObject({
                value: null,
                availability: 'not_reported',
            })
            expect(
                await store.listLatestContentObservations({ ...input, subjectId: 'user-2' })
            ).toBeNull()
            expect(
                (
                    await store.listLatestContentObservations({
                        ...input,
                        projectId: foreign.project.id,
                        subjectId: 'user-2',
                    })
                )?.observations
            ).toEqual([])
            await expect(
                store.listLatestContentObservations({ ...input, publicationIds: [] })
            ).rejects.toThrow()
            await expect(
                store.listLatestContentObservations({ ...input, publicationIds: ['same', 'same'] })
            ).rejects.toThrow()
            await expect(
                store.listLatestContentObservations({
                    ...input,
                    publicationIds: Array.from({ length: 26 }, (_, i) => String(i)),
                })
            ).rejects.toThrow()
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('lists only known provider publications and never discovers account content', async () => {
        const database = (await openTestDatabase()).database
        try {
            const manual = createManualStore(database, { now: () => now })
            const project = await manual.createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Known content project',
                subjectId: 'user-1',
                displayName: 'Operator',
            })
            await grantProjectAccess(database, project.project.id, 'user-1')
            const channel = await manual.createChannel({
                projectId: project.project.id,
                subjectId: 'user-1',
                name: 'Bluesky',
            })
            if (channel === null) throw new Error('The test channel is missing')
            const created = await manual.createPost({
                projectId: project.project.id,
                subjectId: 'user-1',
                sourceContent: {
                    body: { text: 'Known provider content', format: 'plain_text' },
                    media: [],
                },
                publications: [{ channelId: channel.id }],
            })
            if (created === null) throw new Error('The test publication is missing')
            const publicationId = created.publications[0]?.id
            if (publicationId === undefined) throw new Error('The publication ID is missing')

            // A channel published by hand refuses publishers (GH #146).
            await database.sql
                .statement("update channels set execution_mode = 'automatic' where id = ?1")
                .run(channel.id)
            await database.sql
                .statement(
                    'insert into publishers (id, workspace_id, channel_id, kind, created_at, updated_at) ' +
                        "values (?1, (select workspace_id from projects where id = ?2), ?3, 'bluesky', ?4, ?4)"
                )
                .run('publisher-1', project.project.id, channel.id, now)
            await database.sql
                .statement('update publications set external_id = ?1 where id = ?2')
                .run('at://did:plc:provider-analytics/app.bsky.feed.post/3known', publicationId)

            const store = createProviderAnalyticsStore(database)
            expect(
                await store.listKnownProviderContent({
                    projectId: project.project.id,
                    subjectId: 'user-1',
                    provider: 'bluesky',
                    channelId: channel.id,
                })
            ).toEqual([
                {
                    channelId: channel.id,
                    postdotEntityType: 'publication',
                    postdotEntityId: publicationId,
                    providerSubjectId: 'at://did:plc:provider-analytics/app.bsky.feed.post/3known',
                    providerSubjectLabel: null,
                },
            ])
        } finally {
            await closeTestDatabase(database)
        }
    })
})

it('paginates a publication metric deterministically through tied timestamps without including other metrics, entities or projects', async () => {
    const database = (await openTestDatabase()).database
    try {
        const manual = createManualStore(database, { now: () => now })
        const { project } = await manual.createProject({
            workspaceId: await seedTestWorkspace(database),
            name: 'History',
            subjectId: 'owner',
            displayName: 'Owner',
        })
        await grantProjectAccess(database, project.id, 'owner')
        let sequence = 0
        const store = createProviderAnalyticsStore(database, {
            createId: () => `history-${String(++sequence).padStart(4, '0')}`,
        })
        const sample = (providerSubjectId: string, fetchedAt: number, extra = {}) => ({
            ...observation(project.id, fetchedAt),
            subjectType: 'content' as const,
            providerSubjectId,
            postdotEntityType: 'publication' as const,
            postdotEntityId: 'publication-history',
            metricName: 'likeCount',
            ...extra,
        })
        await store.recordObservations({
            projectId: project.id,
            subjectId: 'owner',
            observations: [
                sample('one', now),
                sample('two', now),
                sample('three', now - 1),
                sample('four', now - 2),
                sample('other-metric', now, { metricName: 'replyCount' }),
                sample('other-entity', now, { postdotEntityType: 'channel' as const }),
                sample('other-publication', now, { postdotEntityId: 'other' }),
            ],
        })
        const input = {
            projectId: project.id,
            subjectId: 'owner',
            provider: 'bluesky',
            postdotEntityType: 'publication' as const,
            postdotEntityId: 'publication-history',
            metricName: 'likeCount',
            limit: 2,
        }
        const first = (await store.listObservations(input))!
        expect(first.observations.map(item => item.providerSubjectId)).toEqual(['two', 'one'])
        expect(first.hasMore).toBe(true)
        expect(first.nextCursor).toBeString()
        const second = (await store.listObservations({ ...input, cursor: first.nextCursor }))!
        expect(second.observations.map(item => item.providerSubjectId)).toEqual(['three', 'four'])
        expect(second.hasMore).toBe(false)
        expect(second.nextCursor).toBeNull()
        expect(
            await store.listObservations({
                ...input,
                subjectId: 'foreign-user',
                cursor: first.nextCursor,
            })
        ).toBeNull()
        await expect(store.listObservations({ ...input, cursor: 'invalid' })).rejects.toThrow(
            'Invalid provider analytics cursor'
        )
    } finally {
        await closeTestDatabase(database)
    }
})

it('provider analytics admits a live grant without an actor and refuses a revoked grant whose actor remains', async () => {
    const database = (await openTestDatabase()).database
    try {
        const manual = createManualStore(database, { now: () => now })
        const { project } = await manual.createProject({
            workspaceId: await seedTestWorkspace(database),
            name: 'Grant access project',
            subjectId: 'user-1',
            displayName: 'Operator',
        })
        await grantProjectAccess(database, project.id, 'user-1')
        const store = createProviderAnalyticsStore(database)

        // A grant with no actor row admits on the grant alone.
        await grantProjectAccess(database, project.id, 'grant-only-user')
        expect(
            await store.recordObservations({
                projectId: project.id,
                subjectId: 'grant-only-user',
                observations: [observation(project.id, now, 3)],
            })
        ).not.toBeNull()
        expect(
            await store.listObservations({
                projectId: project.id,
                subjectId: 'grant-only-user',
                provider: 'bluesky',
            })
        ).not.toBeNull()

        // Revoking the fixture member's grant leaves the actor behind; it must not admit.
        await database.sql
            .statement('delete from project_user_grants where project_id = ?1 and user_id = ?2')
            .run(project.id, 'user-1')
        expect(
            await store.listObservations({
                projectId: project.id,
                subjectId: 'user-1',
                provider: 'bluesky',
            })
        ).toBeNull()
    } finally {
        await closeTestDatabase(database)
    }
})
