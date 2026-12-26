// cspell:words cópia kopie kopia
import { describe, expect, it } from 'bun:test'

import { createManualStore } from '../manual-store'
import { createTaxonomyStore } from '../taxonomy-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '../testing'
import { duplicateTitle } from './publication-draft-lifecycle-store'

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

    it('puts cancelled channels back in drafts that can be scheduled again', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post, publications } = await seedPost(database)
            const [first, second, draft] = publications.map(publication => publication.id)
            const restore = (ids: readonly string[]) =>
                store.restorePublications({
                    projectId,
                    publicationIds: ids,
                    subjectId: 'user-1',
                })
            await store.cancelPostPublications({ projectId, postId: post.id, subjectId: 'user-1' })

            // One publication that cannot come back leaves the others as they are.
            await expect(restore([first!, draft!])).rejects.toMatchObject({
                code: 'invalid_transition',
            })
            expect(await restore([first!, 'missing'])).toBeNull()
            expect(
                (await store.getPublicationEditorState(projectId, first!, 'user-1'))?.publication
                    .state
            ).toBe('cancelled')
            const restored = await restore([first!])
            expect(restored).toMatchObject([{ id: first, state: 'draft', scheduledAt: null }])

            const editor = await store.getPublicationEditorState(projectId, first!, 'user-1')
            expect(editor?.draft.content).toMatchObject({
                body: 'Version for Product announcements',
            })
            const promoted = await store.promotePublicationDraft({
                projectId,
                publicationId: first!,
                subjectId: 'user-1',
                expectedRevision: editor!.draft.revision,
                scheduledAt: now + 7_200_000,
            })
            expect(promoted).toMatchObject({
                state: 'scheduled',
                scheduledAt: now + 7_200_000,
            })
            const events = await store.listAuditEvents(projectId, 'user-1')
            expect(events?.filter(event => event.action === 'publication.restored')).toHaveLength(1)

            await store.deletePost({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
                actorRole: 'owner',
            })
            await expect(restore([second!])).rejects.toMatchObject({ code: 'invalid_transition' })
            expect(await restore(['missing'])).toBeNull()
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
                locale: 'fr',
            })
            if (duplicated.kind !== 'duplicated') throw new Error('Post was not duplicated')
            expect(duplicated.post.id).not.toBe(post.id)
            expect(duplicated.post).toMatchObject({
                title: 'Autumn release (copie)',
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

    it('never stacks the copy marker and marks untitled copies by their first line (PUB-19)', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post, publications } = await seedPost(database)
            const first = await store.duplicatePost({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
                locale: 'fr',
            })
            if (first.kind !== 'duplicated') throw new Error('Post was not duplicated')
            expect(first.post.title).toBe('Autumn release (copie)')
            // Duplicating the copy in another locale replaces the marker, never stacks it.
            const second = await store.duplicatePost({
                projectId,
                postId: first.post.id,
                subjectId: 'user-1',
                locale: 'en',
            })
            if (second.kind !== 'duplicated') throw new Error('Post was not duplicated')
            expect(second.post.title).toBe('Autumn release (copy)')

            const untitled = await store.createPost({
                projectId,
                subjectId: 'user-1',
                sourceContent: sourceContent('No headline here.'),
                publications: [
                    {
                        channelId: publications[0]!.channelId,
                        targetContent: { body: 'No headline here.', media: [] },
                        deliveryMode: 'manual' as const,
                    },
                ],
            })
            if (untitled === null) throw new Error('Untitled post was not created')
            const untitledCopy = await store.duplicatePost({
                projectId,
                postId: untitled.post.id,
                subjectId: 'user-1',
                locale: 'fr',
            })
            if (untitledCopy.kind !== 'duplicated') throw new Error('Post was not duplicated')
            expect(untitledCopy.post.title).toBe('No headline here. (copie)')
        } finally {
            await closeTestDatabase(database)
        }
    })
    it('refuses the confirmed set once the publisher took one of its channels', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post, publications } = await seedPost(database)
            const [taken, waiting] = publications
            // The worker promotes a due publication out of "scheduled" before delivering it.
            await database.sql
                .statement("update publications set state = 'ready' where id = ?1")
                .run(taken!.id)

            await expect(
                store.cancelPostPublications({
                    projectId,
                    postId: post.id,
                    subjectId: 'user-1',
                    expectedPublicationIds: [taken!.id, waiting!.id],
                })
            ).rejects.toMatchObject({ code: 'write_conflict' })
            const states = async () =>
                (await store.listPublicationSummaries(projectId, 'user-1'))
                    ?.filter(summary => summary.postId === post.id)
                    .map(summary => [summary.id, summary.state])
            expect(await states()).toEqual(
                expect.arrayContaining([
                    [taken!.id, 'ready'],
                    [waiting!.id, 'scheduled'],
                ])
            )

            // Without a confirmed set, only what is still scheduled stops.
            const cancelled = await store.cancelPostPublications({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
            })
            expect(cancelled?.map(publication => publication.id)).toEqual([waiting!.id])
            expect(await states()).toEqual(
                expect.arrayContaining([
                    [taken!.id, 'ready'],
                    [waiting!.id, 'cancelled'],
                ])
            )
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('gives the duplicate its own tag assignments', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post, publications } = await seedPost(database)
            const taxonomy = createTaxonomyStore(database, { now: () => now })
            const launch = await taxonomy.createTag({
                projectId,
                subjectId: 'user-1',
                name: 'Launch',
            })
            await taxonomy.replacePublicationTags({
                projectId,
                publicationId: publications[0]!.id,
                subjectId: 'user-1',
                tagIds: [launch!.id],
            })

            const duplicated = await store.duplicatePost({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
            })
            if (duplicated.kind !== 'duplicated') throw new Error('Post was not duplicated')
            const copy = duplicated.publications.find(
                publication => publication.channelId === publications[0]!.channelId
            )!
            expect(copy.id).not.toBe(publications[0]!.id)
            const tagsOf = async (publicationId: string) =>
                (await store.listPublicationSummaries(projectId, 'user-1'))?.find(
                    summary => summary.id === publicationId
                )?.tagIds
            expect(await tagsOf(copy.id)).toEqual([launch!.id])

            // Changing the copy's tags leaves the original's alone.
            await taxonomy.replacePublicationTags({
                projectId,
                publicationId: copy.id,
                subjectId: 'user-1',
                tagIds: [],
            })
            expect(await tagsOf(copy.id)).toEqual([])
            expect(await tagsOf(publications[0]!.id)).toEqual([launch!.id])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('keeps the marked title inside the smallest copied-channel limit (PUB-19)', () => {
        const longTitle = 'A'.repeat(98)
        // YouTube caps titles at 100: the base trims so the marker still fits.
        expect(duplicateTitle(longTitle, 'en', 100)).toBe(`${'A'.repeat(93)} (copy)`)
        expect(duplicateTitle(longTitle, 'fr', 100)?.length).toBeLessThanOrEqual(100)
        // Already-marked titles are stripped before the limit applies, never stacked.
        expect(duplicateTitle(`${longTitle} (copy)`, 'fr', 100)).toBe(`${'A'.repeat(92)} (copie)`)
        expect(duplicateTitle('A repeated title', 'pt', 100)).toBe('A repeated title (cópia)')
        expect(duplicateTitle('A repeated title (cópia)', 'pt', 100)).toBe(
            'A repeated title (cópia)'
        )
        expect(duplicateTitle('A repeated title', 'nl', 100)).toBe('A repeated title (kopie)')
        expect(duplicateTitle('A repeated title (kopie)', 'nl', 100)).toBe(
            'A repeated title (kopie)'
        )
        expect(duplicateTitle('A repeated title', 'pl', 100)).toBe('A repeated title (kopia)')
        expect(duplicateTitle('A repeated title (kopia)', 'pl', 100)).toBe(
            'A repeated title (kopia)'
        )
        // A limit too small for the marker drops it and keeps the base in bounds.
        expect(duplicateTitle('A repeated title', 'en', 5)).toBe('A rep')
        // No limit declared: behaviour is unchanged.
        expect(duplicateTitle(longTitle, 'en')).toBe(`${longTitle} (copy)`)
        expect(duplicateTitle(null, 'en', 100)).toBeNull()
    })
})
