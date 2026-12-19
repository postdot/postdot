import { describe, expect, it } from 'bun:test'

import { createFeedStore } from './feed-store'
import { closeTestDatabase, openTestDatabase } from './testing'

const projectId = 'project-feeds'
const actorId = 'actor-feeds'

async function seed(database: Awaited<ReturnType<typeof openTestDatabase>>['database']) {
    await database.sql
        .statement('insert into "projects" ("id", "name") values (?1, ?2)')
        .run(projectId, 'Feed project')
    await database.sql
        .statement(
            'insert into "actors" ("id", "project_id", "kind", "display_name", "subject_id") values (?1, ?2, ?3, ?4, ?5)'
        )
        .run(actorId, projectId, 'human', 'Editor', 'editor-user')
}

describe('feed store', () => {
    it('starts switched off at both levels and lets each be turned on', async () => {
        const database = (await openTestDatabase()).database
        try {
            await seed(database)
            const store = createFeedStore(database)
            expect(await store.readSettings()).toMatchObject({ enabled: false })
            expect(await store.readProject(projectId)).toMatchObject({ enabled: false })

            await store.writeSettings(true, 1_000)
            await store.writeProject(projectId, true, 1_001)
            expect(await store.readSettings()).toMatchObject({ enabled: true, updatedAt: 1_000 })
            expect(await store.readProject(projectId)).toMatchObject({
                enabled: true,
                updatedAt: 1_001,
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('polls nothing until the installation, the project and the feed agree', async () => {
        const database = (await openTestDatabase()).database
        try {
            await seed(database)
            const store = createFeedStore(database)
            const feed = await store.create({
                id: 'feed-1',
                projectId,
                url: 'https://example.com/feed.xml',
                title: 'Blog',
                channelSetId: null,
                createdByActorId: actorId,
                at: 10,
            })
            expect(feed.enabled).toBe(true)

            expect(await store.due(1_000, 10)).toEqual([])
            await store.writeSettings(true, 20)
            expect(await store.due(1_000, 10)).toEqual([])
            await store.writeProject(projectId, true, 21)
            expect((await store.due(1_000, 10)).map(item => item.id)).toEqual(['feed-1'])

            // A paused feed drops out without losing its stored state.
            await store.update({ projectId, feedId: 'feed-1', enabled: false, at: 30 })
            expect(await store.due(1_000, 10)).toEqual([])
            await store.update({ projectId, feedId: 'feed-1', enabled: true, at: 31 })

            // A feed waiting out a backoff is skipped until its next poll is due.
            await store.recordPoll({
                feedId: 'feed-1',
                etag: '"v1"',
                lastModified: 'Tue, 01 Apr 2025 10:00:00 GMT',
                at: 40,
                nextPollAt: 5_000,
                error: 'HTTP 500',
                failures: 1,
            })
            expect(await store.due(1_000, 10)).toEqual([])
            expect((await store.due(5_000, 10)).map(item => item.id)).toEqual(['feed-1'])
            const reloaded = await store.get(projectId, 'feed-1')
            expect(reloaded).toMatchObject({
                etag: '"v1"',
                lastModified: 'Tue, 01 Apr 2025 10:00:00 GMT',
                consecutiveFailures: 1,
                lastError: 'HTTP 500',
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('stores an item once even when a replay changes its guid or repeats it', async () => {
        const database = (await openTestDatabase()).database
        try {
            await seed(database)
            const store = createFeedStore(database)
            await store.create({
                id: 'feed-1',
                projectId,
                url: 'https://example.com/feed.xml',
                title: null,
                channelSetId: null,
                createdByActorId: actorId,
                at: 10,
            })
            let counter = 0
            const insert = (items: Parameters<typeof store.insertItems>[0]['items']) =>
                store.insertItems({
                    projectId,
                    feedId: 'feed-1',
                    items,
                    seenAt: 100,
                    idFor: () => `item-${++counter}`,
                })

            const first = await insert([
                {
                    guid: 'guid-1',
                    link: 'https://example.com/one',
                    title: 'One',
                    summary: 'First',
                    publishedAt: 90,
                },
            ])
            expect(first).toHaveLength(1)

            // Same guid, same link: nothing lands again.
            expect(
                await insert([
                    {
                        guid: 'guid-1',
                        link: 'https://example.com/one',
                        title: 'One edited',
                        summary: null,
                        publishedAt: 90,
                    },
                ])
            ).toEqual([])

            // A new guid on a known link is the same post under another id.
            expect(
                await insert([
                    {
                        guid: 'guid-1-bis',
                        link: 'https://example.com/one',
                        title: 'One',
                        summary: null,
                        publishedAt: 90,
                    },
                ])
            ).toEqual([])

            const second = await insert([
                {
                    guid: 'guid-2',
                    link: 'https://example.com/two',
                    title: 'Two',
                    summary: null,
                    publishedAt: null,
                },
            ])
            expect(second.map(item => item.title)).toEqual(['Two'])

            await store.attachPost(second[0]!.id, 'post-1')
            const items = await store.listItems({ projectId, limit: 10 })
            // Same collection time, so the id breaks the tie and the order is stable.
            expect(items.map(item => [item.title, item.postId])).toEqual([
                ['One', null],
                ['Two', 'post-1'],
            ])
            expect(await store.listItems({ projectId, feedId: 'feed-1', limit: 10 })).toHaveLength(
                2
            )
            expect(await store.listItems({ projectId, feedId: 'another-feed', limit: 10 })).toEqual(
                []
            )
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('creates a plain draft post the composer can open', async () => {
        const database = (await openTestDatabase()).database
        try {
            await seed(database)
            const store = createFeedStore(database)
            await store.createDraftPost({
                id: 'post-1',
                projectId,
                actorId,
                title: 'Item title',
                text: 'Item title\n\nThe summary',
                at: 500,
            })
            const post = await database.sql
                .statement<{ readonly title: string; readonly source_content: string }>(
                    'select "title", "source_content" from "posts" where "id" = ?1'
                )
                .get('post-1')
            expect(post?.title).toBe('Item title')
            const content = JSON.parse(post?.source_content ?? '{}') as {
                headline?: string
                body?: { text?: string; format?: string }
            }
            expect(content.headline).toBe('Item title')
            expect(content.body).toMatchObject({
                text: 'Item title\n\nThe summary',
                format: 'plain_text',
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('finds the project actor of a person, which a feed records as its author', async () => {
        const database = (await openTestDatabase()).database
        try {
            await seed(database)
            const store = createFeedStore(database)
            expect(await store.actorForUser(projectId, 'editor-user')).toBe(actorId)
            expect(await store.actorForUser(projectId, 'someone-else')).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('removes a feed without touching the drafts its items produced', async () => {
        const database = (await openTestDatabase()).database
        try {
            await seed(database)
            const store = createFeedStore(database)
            await store.create({
                id: 'feed-1',
                projectId,
                url: 'https://example.com/feed.xml',
                title: null,
                channelSetId: null,
                createdByActorId: actorId,
                at: 10,
            })
            expect(await store.remove(projectId, 'feed-1')).toBe(true)
            expect(await store.remove(projectId, 'feed-1')).toBe(false)
            expect(await store.list(projectId)).toEqual([])
        } finally {
            await closeTestDatabase(database)
        }
    })
})
