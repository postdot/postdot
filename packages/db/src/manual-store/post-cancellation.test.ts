import { describe, expect, it } from 'bun:test'

import { createManualStore } from '../manual-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '../testing'

const now = 1_800_000_000_000
const sourceContent = (text: string) => ({
    body: { text, format: 'plain_text' as const },
    media: [],
})

async function seedPost(database: Awaited<ReturnType<typeof openTestDatabase>>['database']) {
    const store = createManualStore(database, { now: () => now })
    const project = await store.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Launch communications',
        subjectId: 'user-1',
        displayName: 'Riley Chen',
    })
    const projectId = project.project.id
    const channels = []
    for (const name of ['Product announcements', 'Community newsletter', 'Field notes']) {
        const channel = await store.createChannel({ projectId, subjectId: 'user-1', name })
        if (channel === null) throw new Error('Channel was not created')
        channels.push(channel)
    }
    const created = await store.createPost({
        projectId,
        subjectId: 'user-1',
        title: 'Autumn release',
        sourceContent: sourceContent('The autumn release opens on Monday.'),
        publications: channels.map((channel, index) => ({
            channelId: channel.id,
            targetContent: { body: `Version for ${channel.name}`, media: [] },
            deliveryMode: 'manual' as const,
            // The last channel stays an unscheduled draft.
            ...(index < 2 ? { scheduledAt: now + (index + 1) * 3_600_000 } : {}),
        })),
    })
    if (created === null) throw new Error('Post was not created')
    return { store, projectId, post: created.post, publications: created.publications }
}

describe('post cancellation and duplication', () => {
    it('cancels every scheduled channel of a post at once and leaves drafts alone', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post, publications } = await seedPost(database)
            const scheduledIds = publications.slice(0, 2).map(publication => publication.id)

            await expect(
                store.cancelPostPublications({
                    projectId,
                    postId: post.id,
                    subjectId: 'user-1',
                    expectedPublicationIds: scheduledIds.slice(0, 1),
                })
            ).rejects.toMatchObject({ code: 'write_conflict' })

            const cancelled = await store.cancelPostPublications({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
                expectedPublicationIds: scheduledIds,
            })
            expect(cancelled?.map(publication => publication.id)).toEqual(scheduledIds)
            expect(cancelled?.every(publication => publication.state === 'cancelled')).toBe(true)

            const summaries = await store.listPublicationSummaries(projectId, 'user-1')
            expect(
                summaries
                    ?.filter(summary => summary.postId === post.id)
                    .map(summary => summary.state)
                    .sort()
            ).toEqual(['cancelled', 'cancelled', 'draft'])
            const events = await store.listAuditEvents(projectId, 'user-1')
            expect(events?.filter(event => event.action === 'publication.cancelled')).toHaveLength(
                2
            )

            // Nothing left to cancel is not an error.
            expect(
                await store.cancelPostPublications({
                    projectId,
                    postId: post.id,
                    subjectId: 'user-1',
                })
            ).toEqual([])
            expect(
                await store.cancelPostPublications({
                    projectId,
                    postId: 'missing-post',
                    subjectId: 'user-1',
                })
            ).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('starts a new draft post from a cancelled one without touching its history', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post, publications } = await seedPost(database)
            await store.cancelPostPublications({ projectId, postId: post.id, subjectId: 'user-1' })

            const duplicated = await store.duplicatePost({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
            })
            if (duplicated.kind !== 'duplicated') throw new Error('Post was not duplicated')
            expect(duplicated.post.id).not.toBe(post.id)
            expect(duplicated.post).toMatchObject({
                title: 'Autumn release',
                sourceContent: sourceContent('The autumn release opens on Monday.'),
            })
            expect(duplicated.publications.map(publication => publication.state)).toEqual([
                'draft',
                'draft',
                'draft',
            ])
            expect(
                duplicated.publications.map(publication => publication.channelId).sort()
            ).toEqual(publications.map(publication => publication.channelId).sort())
            const firstChannelCopy = duplicated.publications.find(
                publication => publication.channelId === publications[0]!.channelId
            )
            const copy = await store.getPublicationEditorState(
                projectId,
                firstChannelCopy!.id,
                'user-1'
            )
            expect(copy?.draft.content).toEqual({
                body: 'Version for Product announcements',
                media: [],
            })
            const original = await store.getPublicationEditorState(
                projectId,
                publications[0]!.id,
                'user-1'
            )
            expect(original?.publication.state).toBe('cancelled')
            expect(
                await store.duplicatePost({ projectId, postId: 'missing', subjectId: 'user-1' })
            ).toEqual({ kind: 'not_found' })
        } finally {
            await closeTestDatabase(database)
        }
    })
})
