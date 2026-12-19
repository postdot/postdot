import { describe, expect, it } from 'bun:test'

import { validateSourceContent } from '@postdot/core'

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
                createdByActorId: actorId,
                at: 10,
            })
            let counter = 0
            const insert = (item: Parameters<typeof store.insertItemWithDraft>[0]['item']) => {
                counter += 1
                return store.insertItemWithDraft({
                    projectId,
                    feedId: 'feed-1',
                    itemId: `item-${counter}`,
                    postId: `post-${counter}`,
                    actorId,
                    item,
                    draftTitle: item.title,
                    draftText: item.title,
                    seenAt: 100,
                })
            }

            const first = await insert({
                guid: 'guid-1',
                link: 'https://example.com/one',
                title: 'One',
                summary: 'First',
                publishedAt: 90,
            })
            expect(first).toMatchObject({ id: 'item-1', title: 'One', postId: 'post-1' })

            // Same guid, same link: nothing lands again, and no second draft.
            expect(
                await insert({
                    guid: 'guid-1',
                    link: 'https://example.com/one',
                    title: 'One edited',
                    summary: null,
                    publishedAt: 90,
                })
            ).toBeNull()

            // A new guid on a known link is the same post under another id.
            expect(
                await insert({
                    guid: 'guid-1-bis',
                    link: 'https://example.com/one',
                    title: 'One',
                    summary: null,
                    publishedAt: 90,
                })
            ).toBeNull()

            const second = await insert({
                guid: 'guid-2',
                link: 'https://example.com/two',
                title: 'Two',
                summary: null,
                publishedAt: null,
            })
            expect(second).toMatchObject({ id: 'item-4', title: 'Two', postId: 'post-4' })

            const items = await store.listItems({ projectId, limit: 10 })
            // Same collection time, so the id breaks the tie and the order is stable.
            expect(items.map(item => [item.title, item.postId])).toEqual([
                ['One', 'post-1'],
                ['Two', 'post-4'],
            ])
            const drafts = await database.sql
                .statement<{ readonly id: string }>('select "id" from "posts" order by "id" asc')
                .all()
            expect(drafts.map(draft => draft.id)).toEqual(['post-1', 'post-4'])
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

    it('creates a canonical validated draft the composer can open, with no publication', async () => {
        const database = (await openTestDatabase()).database
        try {
            await seed(database)
            const store = createFeedStore(database)
            await store.create({
                id: 'feed-1',
                projectId,
                url: 'https://example.com/feed.xml',
                title: null,
                createdByActorId: actorId,
                at: 10,
            })
            const inserted = await store.insertItemWithDraft({
                projectId,
                feedId: 'feed-1',
                itemId: 'item-1',
                postId: 'post-1',
                actorId,
                item: {
                    guid: 'guid-1',
                    link: 'https://example.com/one',
                    title: 'Item title',
                    summary: 'The summary',
                    publishedAt: 90,
                },
                draftTitle: 'Item title',
                draftText: 'Item title\n\nThe summary',
                seenAt: 500,
            })
            expect(inserted?.postId).toBe('post-1')
            const post = await database.sql
                .statement<{ readonly title: string; readonly source_content: string }>(
                    'select "title", "source_content" from "posts" where "id" = ?1'
                )
                .get('post-1')
            expect(post?.title).toBe('Item title')
            const content = JSON.parse(post?.source_content ?? '{}') as unknown
            expect(validateSourceContent(content).ok).toBe(true)
            expect(content).toMatchObject({
                headline: 'Item title',
                body: { text: 'Item title\n\nThe summary', format: 'plain_text' },
                media: [],
            })
            const publications = await database.sql
                .statement<{ readonly id: string }>(
                    'select "id" from "publications" where "post_id" = ?1'
                )
                .all('post-1')
            expect(publications).toEqual([])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rolls the item back when its draft cannot be stored, and retries it whole', async () => {
        const database = (await openTestDatabase()).database
        try {
            await seed(database)
            const store = createFeedStore(database)
            await store.create({
                id: 'feed-1',
                projectId,
                url: 'https://example.com/feed.xml',
                title: null,
                createdByActorId: actorId,
                at: 10,
            })
            const item = {
                guid: 'guid-1',
                link: 'https://example.com/one',
                title: 'One',
                summary: null,
                publishedAt: null,
            }
            await store.insertItemWithDraft({
                projectId,
                feedId: 'feed-1',
                itemId: 'item-0',
                postId: 'post-taken',
                actorId,
                item: { ...item, guid: 'guid-0', link: 'https://example.com/zero', title: 'Zero' },
                draftTitle: 'Zero',
                draftText: 'Zero',
                seenAt: 100,
            })

            // The draft id is taken, so the post insert fails: the item row
            // written first in the same transaction must not survive it.
            await expect(
                store.insertItemWithDraft({
                    projectId,
                    feedId: 'feed-1',
                    itemId: 'item-1',
                    postId: 'post-taken',
                    actorId,
                    item,
                    draftTitle: 'One',
                    draftText: 'One',
                    seenAt: 100,
                })
            ).rejects.toThrow()
            expect(
                (await store.listItems({ projectId, limit: 10 })).map(entry => entry.title)
            ).toEqual(['Zero'])

            // The retry the next poll makes stores item and draft together.
            const retried = await store.insertItemWithDraft({
                projectId,
                feedId: 'feed-1',
                itemId: 'item-2',
                postId: 'post-2',
                actorId,
                item,
                draftTitle: 'One',
                draftText: 'One',
                seenAt: 200,
            })
            expect(retried).toMatchObject({ id: 'item-2', title: 'One', postId: 'post-2' })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('refuses a draft the canonical content rules reject, storing nothing', async () => {
        const database = (await openTestDatabase()).database
        try {
            await seed(database)
            const store = createFeedStore(database)
            await store.create({
                id: 'feed-1',
                projectId,
                url: 'https://example.com/feed.xml',
                title: null,
                createdByActorId: actorId,
                at: 10,
            })
            await expect(
                store.insertItemWithDraft({
                    projectId,
                    feedId: 'feed-1',
                    itemId: 'item-1',
                    postId: 'post-1',
                    actorId,
                    item: {
                        guid: 'guid-1',
                        link: 'https://example.com/one',
                        title: 'One',
                        summary: null,
                        publishedAt: null,
                    },
                    draftTitle: 'One',
                    draftText: '',
                    seenAt: 100,
                })
            ).rejects.toThrow('Feed draft is invalid')
            expect(await store.listItems({ projectId, limit: 10 })).toEqual([])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('reads an item with no guid back by its exact inserted id', async () => {
        const database = (await openTestDatabase()).database
        try {
            await seed(database)
            const store = createFeedStore(database)
            await store.create({
                id: 'feed-1',
                projectId,
                url: 'https://example.com/feed.xml',
                title: null,
                createdByActorId: actorId,
                at: 10,
            })
            const insert = (itemId: string, postId: string, title: string, link: string) =>
                store.insertItemWithDraft({
                    projectId,
                    feedId: 'feed-1',
                    itemId,
                    postId,
                    actorId,
                    item: { guid: '', link, title, summary: null, publishedAt: null },
                    draftTitle: title,
                    draftText: title,
                    seenAt: 100,
                })
            const first = await insert('item-a', 'post-a', 'Alpha', 'https://example.com/a')
            const second = await insert('item-b', 'post-b', 'Beta', 'https://example.com/b')
            expect(first).toMatchObject({ id: 'item-a', title: 'Alpha', postId: 'post-a' })
            expect(second).toMatchObject({ id: 'item-b', title: 'Beta', postId: 'post-b' })
            // The shared empty guid does not turn the second item into a replay.
            expect(
                await insert('item-c', 'post-c', 'Alpha again', 'https://example.com/a')
            ).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('deduplicates an item with neither guid nor link by its canonical content', async () => {
        const database = (await openTestDatabase()).database
        try {
            await seed(database)
            const store = createFeedStore(database)
            for (const [id, url] of [
                ['feed-1', 'https://example.com/feed.xml'],
                ['feed-2', 'https://example.com/other.xml'],
            ] as const) {
                await store.create({
                    id,
                    projectId,
                    url,
                    title: null,
                    createdByActorId: actorId,
                    at: 10,
                })
            }
            let counter = 0
            const insert = (
                feedId: string,
                item: Parameters<typeof store.insertItemWithDraft>[0]['item'],
                seenAt: number
            ) => {
                counter += 1
                return store.insertItemWithDraft({
                    projectId,
                    feedId,
                    itemId: `item-${counter}`,
                    postId: `post-${counter}`,
                    actorId,
                    item,
                    draftTitle: item.title,
                    draftText: item.title,
                    seenAt,
                })
            }
            const base = {
                guid: '',
                link: '',
                title: 'Digest',
                summary: 'One',
                publishedAt: 90,
            }

            const first = await insert('feed-1', base, 100)
            expect(first).toMatchObject({ id: 'item-1', title: 'Digest', postId: 'post-1' })
            expect(first?.guid).toMatch(/^postdot-feed-fallback:v1:/)

            // A replay at a later poll time is the same item: seenAt, the poll
            // clock, is never part of the fallback identity.
            expect(await insert('feed-1', base, 200)).toBeNull()

            // Changed text under the same title is distinct content.
            expect(await insert('feed-1', { ...base, summary: 'Two' }, 300)).toMatchObject({
                id: 'item-3',
                postId: 'post-3',
            })
            // The same content under a different source date is distinct too.
            expect(await insert('feed-1', { ...base, publishedAt: 91 }, 400)).toMatchObject({
                id: 'item-4',
                postId: 'post-4',
            })
            // The same content in another feed is that feed's own item: the
            // fallback identity is scoped per feed, not shared across feeds.
            expect(await insert('feed-2', base, 500)).toMatchObject({
                id: 'item-5',
                postId: 'post-5',
            })

            expect(await store.listItems({ projectId, feedId: 'feed-1', limit: 10 })).toHaveLength(
                3
            )
            expect(await store.listItems({ projectId, feedId: 'feed-2', limit: 10 })).toHaveLength(
                1
            )
            const drafts = await database.sql
                .statement<{ readonly id: string }>('select "id" from "posts" order by "id" asc')
                .all()
            expect(drafts.map(draft => draft.id)).toEqual(['post-1', 'post-3', 'post-4', 'post-5'])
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

    it('removes a feed and its items but keeps the drafts they produced', async () => {
        const database = (await openTestDatabase()).database
        try {
            await seed(database)
            const store = createFeedStore(database)
            await store.create({
                id: 'feed-1',
                projectId,
                url: 'https://example.com/feed.xml',
                title: null,
                createdByActorId: actorId,
                at: 10,
            })
            await store.insertItemWithDraft({
                projectId,
                feedId: 'feed-1',
                itemId: 'item-1',
                postId: 'post-1',
                actorId,
                item: {
                    guid: 'guid-1',
                    link: 'https://example.com/one',
                    title: 'Kept draft',
                    summary: null,
                    publishedAt: null,
                },
                draftTitle: 'Kept draft',
                draftText: 'Kept draft',
                seenAt: 100,
            })

            expect(await store.remove(projectId, 'feed-1')).toBe(true)
            expect(await store.remove(projectId, 'feed-1')).toBe(false)
            expect(await store.list(projectId)).toEqual([])
            // The item rows went with the feed; the draft post did not.
            expect(await store.listItems({ projectId, limit: 10 })).toEqual([])
            const post = await database.sql
                .statement<{ readonly title: string }>(
                    'select "title" from "posts" where "id" = ?1'
                )
                .get('post-1')
            expect(post?.title).toBe('Kept draft')
        } finally {
            await closeTestDatabase(database)
        }
    })
})
