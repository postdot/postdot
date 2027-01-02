import { describe, expect, it } from 'bun:test'

import { createManualStore } from '../manual-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '../testing'

const now = 1_800_000_000_000

const sourceContent = (text: string) => ({
    body: { text, format: 'plain_text' as const },
    media: [],
})

type Database = Awaited<ReturnType<typeof openTestDatabase>>['database']

async function seed(database: Database) {
    const clock = { value: now }
    const store = createManualStore(database, { now: () => clock.value })
    const project = await store.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Launch communications',
        subjectId: 'user-1',
        displayName: 'Riley Chen',
    })
    const projectId = project.project.id
    const channel = await store.createChannel({
        projectId,
        subjectId: 'user-1',
        name: 'Product announcements',
    })
    if (channel === null) throw new Error('Channel was not created')
    const created = await store.createPost({
        projectId,
        subjectId: 'user-1',
        title: 'Autumn release',
        sourceContent: sourceContent('The autumn release opens on Monday.'),
        publications: [
            {
                channelId: channel.id,
                targetContent: { body: 'Version for the channel', media: [] },
                deliveryMode: 'manual' as const,
            },
        ],
    })
    if (created === null) throw new Error('Post was not created')
    // A second teammate and one project tag, as the access layer would have them.
    await database.sql
        .statement(
            `insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
             values ('actor-user-2', ?1, 'human', 'user-2', 'Bo Mercer', ?2, ?2)`
        )
        .run(projectId, now)
    await database.sql
        .statement(
            `insert into project_tags (id, project_id, name, normalized_name, created_at, updated_at)
             values ('tag-1', ?1, 'Launch', 'launch', ?2, ?2)`
        )
        .run(projectId, now)
    return { store, clock, projectId, post: created.post }
}

describe('post assignment and ideas', () => {
    it('assigns, reassigns and clears a post, refusing non-members', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { clock, store, projectId, post } = await seed(database)
            expect(post.assigneeUserId).toBeNull()

            const assigned = await store.setPostAssignee({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
                assigneeUserId: 'user-2',
            })
            if (assigned.kind !== 'assigned') throw new Error(`Unexpected ${assigned.kind}`)
            expect(assigned.post.assigneeUserId).toBe('user-2')

            // Repeating the same assignment writes nothing new.
            const repeated = await store.setPostAssignee({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
                assigneeUserId: 'user-2',
            })
            if (repeated.kind !== 'assigned') throw new Error(`Unexpected ${repeated.kind}`)
            expect(repeated.post.updatedAt).toBe(assigned.post.updatedAt)

            clock.value = now + 1000
            const outsider = await store.setPostAssignee({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
                assigneeUserId: 'user-9',
            })
            expect(outsider.kind).toBe('invalid_assignee')

            const missing = await store.setPostAssignee({
                projectId,
                postId: 'no-such-post',
                subjectId: 'user-1',
                assigneeUserId: 'user-2',
            })
            expect(missing.kind).toBe('not_found')

            // The assigned filter narrows the queue page to Bo's publications.
            const mine = await store.listPublicationSummaryPage(projectId, 'user-2', {
                assigneeUserId: 'user-2',
            })
            expect(mine?.publications.map(item => item.id)).toHaveLength(1)
            expect(mine?.publications[0]?.assigneeUserId).toBe('user-2')
            const yours = await store.listPublicationSummaryPage(projectId, 'user-1', {
                assigneeUserId: 'user-1',
            })
            expect(yours?.publications).toHaveLength(0)

            const unassigned = await store.setPostAssignee({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
                assigneeUserId: null,
            })
            if (unassigned.kind !== 'assigned') throw new Error(`Unexpected ${unassigned.kind}`)
            expect(unassigned.post.assigneeUserId).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('captures ideas with tags and lists only destination-less posts', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { clock, store, projectId, post } = await seed(database)

            const idea = await store.createIdea({
                projectId,
                subjectId: 'user-2',
                title: 'Ferry pilot follow-up',
                sourceContent: sourceContent('Ask the pilot about the last crossing.'),
                tagIds: ['tag-1'],
            })
            if (idea === null) throw new Error('Idea was not created')
            expect(idea.post.title).toBe('Ferry pilot follow-up')
            expect(idea.post.assigneeUserId).toBeNull()
            expect(idea.tagIds).toEqual(['tag-1'])

            await expect(
                store.createIdea({
                    projectId,
                    subjectId: 'user-1',
                    sourceContent: sourceContent('Nope.'),
                    tagIds: ['no-such-tag'],
                })
            ).rejects.toThrow()

            const ideas = await store.listIdeas({ projectId, subjectId: 'user-1' })
            expect(ideas?.map(record => record.post.id)).toEqual([idea.post.id])
            expect(ideas?.[0]?.tagIds).toEqual(['tag-1'])
            // The seeded post has a publication, so it is not an idea.
            expect(ideas?.some(record => record.post.id === post.id)).toBe(false)

            clock.value = now + 1000
            const second = await store.createIdea({
                projectId,
                subjectId: 'user-1',
                sourceContent: sourceContent('A second thought.'),
            })
            if (second === null) throw new Error('Second idea was not created')
            const ordered = await store.listIdeas({ projectId, subjectId: 'user-1' })
            expect(ordered?.map(record => record.post.id)).toEqual([second.post.id, idea.post.id])

            // Retrying with the same clientRequestId returns the existing idea without duplicating it.
            const keyed = await store.createIdea({
                projectId,
                subjectId: 'user-1',
                sourceContent: sourceContent('Written in a tunnel.'),
                clientRequestId: 'req-idea-tunnel-01',
            })
            const replayed = await store.createIdea({
                projectId,
                subjectId: 'user-1',
                sourceContent: sourceContent('Written in a tunnel.'),
                clientRequestId: 'req-idea-tunnel-01',
            })
            expect(replayed?.post.id).toBe(keyed?.post.id)
            const afterReplay = await store.listIdeas({ projectId, subjectId: 'user-1' })
            expect(afterReplay?.filter(record => record.post.id === keyed?.post.id)).toHaveLength(1)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
