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
    const channels = []
    for (const name of ['Product announcements', 'Field notes']) {
        const channel = await store.createChannel({ projectId, subjectId: 'user-1', name })
        if (channel === null) throw new Error('Channel was not created')
        channels.push(channel)
    }
    const created = await store.createPost({
        projectId,
        subjectId: 'user-1',
        title: 'Autumn release',
        sourceContent: sourceContent('The autumn release opens on Monday.'),
        publications: channels.map(channel => ({
            channelId: channel.id,
            targetContent: { body: `Version for ${channel.name}`, media: [] },
            deliveryMode: 'manual' as const,
        })),
    })
    if (created === null) throw new Error('Post was not created')
    // A second teammate, as the access layer would have enrolled them.
    await database.sql
        .statement(
            `insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
             values ('actor-user-2', ?1, 'human', 'user-2', 'Bo Mercer', ?2, ?2)`
        )
        .run(projectId, now)
    return { store, clock, projectId, post: created.post, publications: created.publications }
}

describe('post comments', () => {
    it('writes, scopes, edits, resolves and counts comments on a post thread', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, clock, projectId, post, publications } = await seed(database)
            const version = publications[0]!

            const whole = await store.createPostComment({
                projectId,
                postId: post.id,
                author: { kind: 'member', subjectId: 'user-1' },
                body: 'First look: does the headline hold?',
                mentionUserIds: ['user-2'],
            })
            if (whole.kind !== 'written') throw new Error(`Unexpected ${whole.kind}`)
            expect(whole.comment).toMatchObject({
                postId: post.id,
                publicationId: null,
                authorName: 'Riley Chen',
                authorUserId: 'user-1',
                reviewLinkId: null,
                mentionUserIds: ['user-2'],
                resolvedAt: null,
            })

            clock.value = now + 1000
            const scoped = await store.createPostComment({
                projectId,
                postId: post.id,
                publicationId: version.id,
                author: { kind: 'member', subjectId: 'user-2' },
                body: 'This version reads long.',
            })
            if (scoped.kind !== 'written') throw new Error(`Unexpected ${scoped.kind}`)
            expect(scoped.comment.publicationId).toBe(version.id)
            expect(scoped.comment.authorName).toBe('Bo Mercer')

            // A version from another post (or a missing one) is refused.
            const wrongScope = await store.createPostComment({
                projectId,
                postId: post.id,
                publicationId: 'no-such-publication',
                author: { kind: 'member', subjectId: 'user-1' },
                body: 'Nowhere to attach this.',
            })
            expect(wrongScope.kind).toBe('invalid_publication')

            const thread = await store.listPostComments({
                projectId,
                postId: post.id,
                subjectId: 'user-2',
            })
            expect(thread?.map(comment => comment.id)).toEqual([
                whole.comment.id,
                scoped.comment.id,
            ])

            // Only the author edits or deletes; anyone else is refused.
            const foreignEdit = await store.updatePostComment({
                projectId,
                commentId: whole.comment.id,
                author: { kind: 'member', subjectId: 'user-2' },
                body: 'Rewritten by someone else.',
            })
            expect(foreignEdit.kind).toBe('forbidden')
            const ownEdit = await store.updatePostComment({
                projectId,
                commentId: whole.comment.id,
                author: { kind: 'member', subjectId: 'user-1' },
                body: 'First look: shorter headline?',
                mentionUserIds: [],
            })
            if (ownEdit.kind !== 'written') throw new Error(`Unexpected ${ownEdit.kind}`)
            expect(ownEdit.comment.body).toBe('First look: shorter headline?')
            expect(ownEdit.comment.mentionUserIds).toEqual([])

            const counts = await store.getUnresolvedCommentCounts({
                projectId,
                postIds: [post.id],
            })
            expect(counts).toEqual(
                expect.arrayContaining([
                    { postId: post.id, publicationId: null, count: 1 },
                    { postId: post.id, publicationId: version.id, count: 1 },
                ])
            )
            expect(counts).toHaveLength(2)

            // Any member may settle the thread; reopening brings the count back.
            const resolved = await store.setPostCommentResolved({
                projectId,
                commentId: whole.comment.id,
                author: { kind: 'member', subjectId: 'user-2' },
                resolved: true,
            })
            if (resolved.kind !== 'written') throw new Error(`Unexpected ${resolved.kind}`)
            expect(resolved.comment.resolvedAt).toBe(now + 1000)
            expect(
                await store.getUnresolvedCommentCounts({ projectId, postIds: [post.id] })
            ).toEqual([{ postId: post.id, publicationId: version.id, count: 1 }])

            const reopened = await store.setPostCommentResolved({
                projectId,
                commentId: whole.comment.id,
                author: { kind: 'member', subjectId: 'user-1' },
                resolved: false,
            })
            if (reopened.kind !== 'written') throw new Error(`Unexpected ${reopened.kind}`)
            expect(reopened.comment.resolvedAt).toBeNull()

            const ownDelete = await store.deletePostComment({
                projectId,
                commentId: scoped.comment.id,
                author: { kind: 'member', subjectId: 'user-1' },
            })
            expect(ownDelete.kind).toBe('forbidden')
            const deleted = await store.deletePostComment({
                projectId,
                commentId: scoped.comment.id,
                author: { kind: 'member', subjectId: 'user-2' },
            })
            expect(deleted.kind).toBe('deleted')

            // Non-members and unknown posts read nothing.
            expect(
                await store.listPostComments({
                    projectId,
                    postId: post.id,
                    subjectId: 'outsider',
                })
            ).toBeNull()
            expect(
                await store.listPostComments({
                    projectId,
                    postId: 'no-such-post',
                    subjectId: 'user-1',
                })
            ).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('lets an external reviewer comment on their version and names them in activity', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post, publications } = await seed(database)
            const version = publications[0]!
            const link = await store.createPublicationReviewLink({
                projectId,
                publicationId: version.id,
                subjectId: 'user-1',
                reviewerName: 'Camille Roux',
                expiresInDays: 7,
            })
            if (link === null) throw new Error('Review link was not created')

            const created = await store.createPostComment({
                projectId,
                postId: post.id,
                author: { kind: 'external', token: link.token },
                body: 'The middle paragraph repeats itself.',
            })
            if (created.kind !== 'written') throw new Error(`Unexpected ${created.kind}`)
            expect(created.comment).toMatchObject({
                publicationId: version.id,
                authorName: 'Camille Roux',
                authorUserId: null,
                reviewLinkId: link.link.id,
                mentionUserIds: [],
            })

            const thread = await store.listExternalPostComments({ token: link.token })
            expect(thread?.map(comment => comment.body)).toEqual([
                'The middle paragraph repeats itself.',
            ])

            // The reviewer cannot touch a member’s comment, only their own.
            const memberComment = await store.createPostComment({
                projectId,
                postId: post.id,
                author: { kind: 'member', subjectId: 'user-1' },
                body: 'Internal note.',
                clientRequestId: 'req-comment-tunnel-01',
            })
            if (memberComment.kind !== 'written')
                throw new Error(`Unexpected ${memberComment.kind}`)
            // Retrying with the same clientRequestId returns the same comment without duplicating it.
            const replayedComment = await store.createPostComment({
                projectId,
                postId: post.id,
                author: { kind: 'member', subjectId: 'user-1' },
                body: 'Internal note.',
                clientRequestId: 'req-comment-tunnel-01',
            })
            expect(replayedComment).toEqual(memberComment)
            const allComments = await store.listPostComments({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
            })
            expect(
                allComments?.filter(comment => comment.id === memberComment.comment.id)
            ).toHaveLength(1)
            const foreignResolve = await store.setPostCommentResolved({
                projectId,
                commentId: memberComment.comment.id,
                author: { kind: 'external', token: link.token },
                resolved: true,
            })
            expect(foreignResolve.kind).toBe('forbidden')
            const ownResolve = await store.setPostCommentResolved({
                projectId,
                commentId: created.comment.id,
                author: { kind: 'external', token: link.token },
                resolved: true,
            })
            expect(ownResolve.kind).toBe('written')

            // The activity feed names the reviewer, the post and the channel.
            const activity = await store.listProjectActivity({
                projectId,
                subjectId: 'user-1',
                kind: 'comment',
            })
            const createdEntry = activity?.entries.find(
                entry =>
                    entry.action === 'post_comment.created' && entry.actorName === 'Camille Roux'
            )
            expect(createdEntry).toMatchObject({
                postId: post.id,
                postTitle: 'Autumn release',
                publicationId: version.id,
                channelName: 'Product announcements',
            })

            // Person filter keeps only that member’s entries.
            const boOnly = await store.listProjectActivity({
                projectId,
                subjectId: 'user-1',
                personUserId: 'user-2',
                kind: 'comment',
            })
            expect(boOnly).toEqual({ entries: [], nextCursor: null })

            // Read page by page, the feed is the same feed: nothing repeated, nothing lost.
            const whole = await store.listProjectActivity({ projectId, subjectId: 'user-1' })
            // A channel's own entry carries its name, which the action alone does not say.
            expect(whole!.entries.find(entry => entry.entityType === 'channel')).toMatchObject({
                action: 'channel.created',
                channelName: 'Field notes',
            })
            const read: string[] = []
            let after: string | null = null
            do {
                const page = await store.listProjectActivity({
                    projectId,
                    subjectId: 'user-1',
                    limit: 2,
                    after,
                })
                read.push(...page!.entries.map(entry => entry.id))
                after = page!.nextCursor
            } while (after !== null)
            expect(read.length).toBeGreaterThan(2)
            expect(read).toEqual(whole!.entries.map(entry => entry.id))
        } finally {
            await closeTestDatabase(database)
        }
    })
})
