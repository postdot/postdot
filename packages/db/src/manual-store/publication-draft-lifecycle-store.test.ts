import { describe, expect, it } from 'bun:test'

import { createManualStore } from '../manual-store'
import { createTaxonomyStore } from '../taxonomy-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '../testing'

const sourceContent = (text: string) => ({
    body: { text, format: 'plain_text' as const },
    media: [],
})

describe('publication draft lifecycle store', () => {
    it('duplicates a draft as a new draft and deletes the original post when it is orphaned', async () => {
        const database = (await openTestDatabase()).database

        try {
            const now = 1_800_000_000_000
            const store = createManualStore(database, { now: () => now })
            const taxonomy = createTaxonomyStore(database, { now: () => now })
            const project = await store.createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Draft lifecycle project',
                subjectId: 'user-1',
                displayName: 'Draft lifecycle operator',
            })
            const channel = await store.createChannel({
                projectId: project.project.id,
                subjectId: 'user-1',
                name: 'Draft lifecycle channel',
            })
            expect(channel).not.toBeNull()

            const created = await store.createPost({
                projectId: project.project.id,
                subjectId: 'user-1',
                title: 'A reusable draft',
                sourceContent: sourceContent('Shared draft source'),
                publications: [
                    {
                        channelId: channel?.id ?? '',
                        targetContent: { body: 'Draft target', media: [] },
                        deliveryMode: 'manual',
                    },
                ],
            })
            expect(created).not.toBeNull()
            const publication = created?.publications[0]
            expect(publication).toMatchObject({ state: 'draft', deliveryMode: 'manual' })
            if (publication === undefined) throw new Error('Draft publication was not created')
            const tag = await taxonomy.createTag({
                projectId: project.project.id,
                subjectId: 'user-1',
                name: 'Reusable',
            })
            expect(tag).not.toBeNull()
            if (tag === null) throw new Error('Publication tag was not created')
            await taxonomy.replacePublicationTags({
                projectId: project.project.id,
                publicationId: publication.id,
                subjectId: 'user-1',
                tagIds: [tag.id],
            })

            const duplicated = await store.duplicateDraftPublication({
                projectId: project.project.id,
                publicationId: publication.id,
                subjectId: 'user-1',
            })
            expect(duplicated).toMatchObject({
                kind: 'duplicated',
                post: { title: 'A reusable draft (copy)' },
                publication: { state: 'draft', deliveryMode: 'manual' },
            })
            if (duplicated.kind !== 'duplicated') throw new Error('Draft was not duplicated')
            expect(duplicated.post.id).not.toBe(publication.postId)
            expect(duplicated.publication.id).not.toBe(publication.id)
            expect(
                (await store.listPublicationSummaries(project.project.id, 'user-1'))?.find(
                    item => item.id === duplicated.publication.id
                )?.tagIds
            ).toEqual([tag.id])
            expect(
                await store.getPublicationEditorState(
                    project.project.id,
                    duplicated.publication.id,
                    'user-1'
                )
            ).toMatchObject({
                post: { title: 'A reusable draft (copy)' },
                draft: { content: { body: 'Draft target', media: [] } },
            })

            // Duplicating a duplicate never stacks a second marker. An untitled
            // post has no title to mark, so the copy carries the marked first
            // line as its title while its body stays byte-identical (PUB-19:
            // body-only posts are the common case, and queue rows name posts
            // by that first line).
            const secondDuplicate = await store.duplicateDraftPublication({
                projectId: project.project.id,
                publicationId: duplicated.publication.id,
                subjectId: 'user-1',
            })
            if (secondDuplicate.kind !== 'duplicated')
                throw new Error('Duplicate was not duplicated again')
            expect(secondDuplicate.post.title).toBe('A reusable draft (copy)')
            const untitled = await store.createPost({
                projectId: project.project.id,
                subjectId: 'user-1',
                title: null,
                sourceContent: sourceContent('Body first line must not become a title'),
                publications: [
                    {
                        channelId: channel?.id ?? '',
                        targetContent: { body: 'Untitled target', media: [] },
                        deliveryMode: 'manual',
                    },
                ],
            })
            const untitledPublication = untitled?.publications[0]
            if (untitledPublication === undefined) throw new Error('Untitled draft was not created')
            const untitledDuplicate = await store.duplicateDraftPublication({
                projectId: project.project.id,
                publicationId: untitledPublication.id,
                subjectId: 'user-1',
            })
            if (untitledDuplicate.kind !== 'duplicated')
                throw new Error('Untitled draft was not duplicated')
            expect(untitledDuplicate.post.title).toBe(
                'Body first line must not become a title (copy)'
            )
            expect(
                await store.getPublicationEditorState(
                    project.project.id,
                    untitledDuplicate.publication.id,
                    'user-1'
                )
            ).toMatchObject({
                post: {
                    sourceContent: sourceContent('Body first line must not become a title'),
                },
            })

            expect(
                await store.deleteDraftPublication({
                    projectId: project.project.id,
                    publicationId: publication.id,
                    subjectId: 'user-1',
                })
            ).toEqual({ kind: 'deleted', postDeleted: true })
            expect(
                await store.getPublicationEditorState(project.project.id, publication.id, 'user-1')
            ).toBeNull()
            expect(
                await store.deleteDraftPublication({
                    projectId: project.project.id,
                    publicationId: publication.id,
                    subjectId: 'user-1',
                })
            ).toEqual({ kind: 'not_found' })
        } finally {
            await closeTestDatabase(database)
        }
    })
})
