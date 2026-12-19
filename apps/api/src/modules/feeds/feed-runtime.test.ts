import { describe, expect, it } from 'bun:test'

import { createFeedStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import type { FeedFetcher, FeedFetchResponse } from './feed-runtime'
import { createFeedRuntime } from './feed-runtime'

const projectId = 'project-runtime'
const actorId = 'actor-runtime'

const rss = (items: readonly string[]) =>
    `<rss version="2.0"><channel><title>Notes</title>${items.join('')}</channel></rss>`

const item = (id: string) =>
    `<item><title>Item ${id}</title><link>https://example.com/${id}</link><guid>${id}</guid><description>Summary ${id}</description></item>`

function response(
    status: number,
    body: string,
    headers: Readonly<Record<string, string>> = {}
): FeedFetchResponse {
    return { status, headers, body: new TextEncoder().encode(body), bodyTruncated: false }
}

interface Call {
    readonly url: string
    readonly headers: Readonly<Record<string, string>>
}

async function seed() {
    const opened = await openTestDatabase()
    const database = opened.database
    await database.sql
        .statement('insert into "projects" ("id", "name") values (?1, ?2)')
        .run(projectId, 'Runtime project')
    await database.sql
        .statement(
            'insert into "actors" ("id", "project_id", "kind", "display_name", "subject_id") values (?1, ?2, ?3, ?4, ?5)'
        )
        .run(actorId, projectId, 'human', 'Editor', 'editor-user')
    const store = createFeedStore(database)
    await store.writeSettings(true, 1)
    await store.writeProject(projectId, true, 1)
    await store.create({
        id: 'feed-1',
        projectId,
        url: 'https://example.com/feed.xml',
        title: null,
        createdByActorId: actorId,
        at: 1,
    })
    return { database, store }
}

function runtimeFor(
    store: ReturnType<typeof createFeedStore>,
    fetcher: FeedFetcher,
    clock: { now: number }
) {
    return createFeedRuntime({
        store,
        fetcher,
        now: () => clock.now,
        intervalMs: 60_000,
        newId: (() => {
            let counter = 0
            return () => `generated-${++counter}`
        })(),
    })
}

describe('feed polling runtime', () => {
    it('does nothing at all while the installation switch is off', async () => {
        const { database, store } = await seed()
        try {
            await store.writeSettings(false, 2)
            const calls: Call[] = []
            const runtime = runtimeFor(
                store,
                async (url, init) => {
                    calls.push({ url, headers: init.headers })
                    return response(200, rss([item('1')]))
                },
                { now: 1_000 }
            )
            const report = await runtime.pollOnce()
            expect(report).toMatchObject({ skipped: 'installation_disabled', due: 0, polled: 0 })
            expect(calls).toEqual([])
            expect(await store.listItems({ projectId, limit: 10 })).toEqual([])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('turns new items into drafts, then sends validators and takes a 304', async () => {
        const { database, store } = await seed()
        try {
            const clock = { now: 1_000 }
            const calls: Call[] = []
            let answer = response(200, rss([item('1')]), {
                etag: '"v1"',
                'last-modified': 'Tue, 01 Apr 2025 10:00:00 GMT',
            })
            const runtime = runtimeFor(
                store,
                async (url, init) => {
                    calls.push({ url, headers: init.headers })
                    return answer
                },
                clock
            )

            const first = await runtime.pollOnce()
            expect(first).toMatchObject({ polled: 1, newItems: 1, drafts: 1, failed: 0 })
            const items = await store.listItems({ projectId, limit: 10 })
            expect(items).toHaveLength(1)
            expect(items[0]).toMatchObject({ title: 'Item 1', link: 'https://example.com/1' })
            expect(items[0]?.postId).toBeString()

            // The draft carries the item, never a scheduled publication.
            const post = await database.sql
                .statement<{ readonly title: string }>(
                    'select "title" from "posts" where "id" = ?1'
                )
                .get(items[0]?.postId ?? '')
            expect(post?.title).toBe('Item 1')
            const publications = await database.sql
                .statement<{ readonly id: string }>(
                    'select "id" from "publications" where "post_id" = ?1'
                )
                .all(items[0]?.postId ?? '')
            expect(publications).toEqual([])

            // One hour later the feed is due again and asks with its validators.
            clock.now = 1_000 + 60_000
            answer = response(304, '')
            const second = await runtime.pollOnce()
            expect(second).toMatchObject({ polled: 1, unchanged: 1, newItems: 0, drafts: 0 })
            expect(calls[1]?.headers).toMatchObject({
                'if-none-match': '"v1"',
                'if-modified-since': 'Tue, 01 Apr 2025 10:00:00 GMT',
            })

            // A feed that answered 304 stays due on its regular cadence.
            clock.now = 1_000 + 120_000
            await runtime.pollOnce()
            expect(calls).toHaveLength(3)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('does not draft the same item twice when a feed replays it', async () => {
        const { database, store } = await seed()
        try {
            const runtime = runtimeFor(
                store,
                async () => response(200, rss([item('1'), item('2')])),
                { now: 1_000 }
            )
            await runtime.pollOnce()
            const again = await runtime.pollOnce()
            expect(again).toMatchObject({ newItems: 0, drafts: 0, failed: 0 })
            const items = await store.listItems({ projectId, limit: 10 })
            expect(items).toHaveLength(2)
            expect(new Set(items.map(entry => entry.postId)).size).toBe(2)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('does not redraft an item with neither guid nor link when a feed replays it', async () => {
        const { database, store } = await seed()
        try {
            const anonymous = (summary: string) =>
                `<item><title>Digest</title><description>${summary}</description><pubDate>Tue, 01 Apr 2025 10:00:00 GMT</pubDate></item>`
            let body = rss([anonymous('One')])
            const clock = { now: 1_000 }
            const runtime = runtimeFor(store, async () => response(200, body), clock)

            expect(await runtime.pollOnce()).toMatchObject({ newItems: 1, drafts: 1, failed: 0 })

            // The same payload at the next due poll is the same item, even
            // though it carries no guid and no link to deduplicate on.
            clock.now += 120_000
            expect(await runtime.pollOnce()).toMatchObject({ newItems: 0, drafts: 0, failed: 0 })
            expect(await store.listItems({ projectId, limit: 10 })).toHaveLength(1)

            // Changed text under the same title is distinct content, so it
            // becomes a draft of its own instead of being conflated.
            body = rss([anonymous('Two')])
            clock.now += 120_000
            expect(await runtime.pollOnce()).toMatchObject({ newItems: 1, drafts: 1, failed: 0 })
            expect(await store.listItems({ projectId, limit: 10 })).toHaveLength(2)

            // The same item in a second feed is that feed's own draft: the
            // fallback identity is scoped per feed.
            await store.create({
                id: 'feed-2',
                projectId,
                url: 'https://example.com/second.xml',
                title: null,
                createdByActorId: actorId,
                at: 2,
            })
            body = rss([anonymous('One')])
            clock.now += 120_000
            expect(await runtime.pollOnce()).toMatchObject({ newItems: 1, drafts: 1, failed: 0 })
            const items = await store.listItems({ projectId, limit: 10 })
            expect(items).toHaveLength(3)
            expect(new Set(items.map(entry => entry.postId)).size).toBe(3)
            expect(
                (await store.listItems({ projectId, feedId: 'feed-2', limit: 10 })).map(
                    entry => entry.title
                )
            ).toEqual(['Digest'])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('backs off from a failing feed without stopping the other feeds', async () => {
        const { database, store } = await seed()
        try {
            await store.create({
                id: 'feed-2',
                projectId,
                url: 'https://example.com/second.xml',
                title: null,
                createdByActorId: actorId,
                at: 2,
            })
            const clock = { now: 1_000 }
            const runtime = runtimeFor(
                store,
                async url => {
                    if (url.endsWith('feed.xml')) return response(500, 'boom')
                    return response(200, rss([item('2')]))
                },
                clock
            )

            const first = await runtime.pollOnce()
            expect(first).toMatchObject({ polled: 1, newItems: 1, failed: 1 })
            const failed = await store.get(projectId, 'feed-1')
            expect(failed?.consecutiveFailures).toBe(1)
            expect(failed?.lastError).toContain('500')
            // The backoff is a wait, not a retry on the next tick.
            expect(failed?.nextPollAt).toBeGreaterThan(1_000 + 60_000)

            clock.now = 1_000 + 60_000
            const second = await runtime.pollOnce()
            expect(second.due).toBe(1)

            // The second failure waits longer than the first.
            clock.now = 1_000 + 24 * 60 * 60 * 1000
            await store.recordPoll({
                feedId: 'feed-2',
                etag: null,
                lastModified: null,
                at: clock.now,
                nextPollAt: 0,
                error: null,
                failures: 0,
            })
            const third = await runtime.pollOnce()
            expect(third.failed).toBe(1)
            const twice = await store.get(projectId, 'feed-1')
            expect(twice?.consecutiveFailures).toBe(2)
            expect((twice?.nextPollAt ?? 0) - clock.now).toBeGreaterThan(
                (failed?.nextPollAt ?? 0) - 1_000
            )
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('records a redirect as a failure instead of following it', async () => {
        const { database, store } = await seed()
        try {
            const clock = { now: 1_000 }
            let body = response(302, '')
            const runtime = runtimeFor(store, async () => body, clock)
            const report = await runtime.pollOnce()
            expect(report.failed).toBe(1)
            const feed = await store.get(projectId, 'feed-1')
            expect(feed?.lastError).toContain('redirect_not_followed')
            expect(feed?.consecutiveFailures).toBe(1)

            // A document that is not a feed fails the same way, with its reason,
            // once the backoff of the previous failure has passed.
            clock.now += 7 * 24 * 60 * 60 * 1000
            body = response(200, '<html><body>Not a feed</body></html>')
            const second = await runtime.pollOnce()
            expect(second.failed).toBe(1)
            expect((await store.get(projectId, 'feed-1'))?.lastError).toContain('not_a_feed')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('stops asking a feed the person paused', async () => {
        const { database, store } = await seed()
        try {
            const calls: string[] = []
            const runtime = runtimeFor(
                store,
                async url => {
                    calls.push(url)
                    return response(200, rss([item('1')]))
                },
                { now: 1_000 }
            )
            await store.update({ projectId, feedId: 'feed-1', enabled: false, at: 5 })
            expect(await runtime.pollOnce()).toMatchObject({ due: 0 })
            expect(calls).toEqual([])

            // The project switch is the second key, and the installation the third.
            await store.update({ projectId, feedId: 'feed-1', enabled: true, at: 6 })
            await store.writeProject(projectId, false, 7)
            expect(await runtime.pollOnce()).toMatchObject({ due: 0 })
            await store.writeProject(projectId, true, 8)
            expect(await runtime.pollOnce()).toMatchObject({ due: 1 })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rolls a failed item back whole and drafts it on the retry poll', async () => {
        const { database, store } = await seed()
        try {
            // The runtime draws ids in pairs per item (item, then its draft),
            // so the second draft of the first poll is generated-4. A post
            // already holding that id makes its insert fail inside the same
            // transaction that stored the item.
            await database.sql
                .statement(
                    `insert into "posts" ("id", "project_id", "title", "source_content", "source_revision", "created_by_actor_id", "created_at", "updated_at")
                    values ('generated-4', ?1, 'Blocker', '{}', 1, ?2, 1, 1)`
                )
                .run(projectId, actorId)
            const clock = { now: 1_000 }
            const runtime = runtimeFor(
                store,
                async () => response(200, rss([item('1'), item('2')])),
                clock
            )

            const first = await runtime.pollOnce()
            expect(first).toMatchObject({ failed: 1, drafts: 0 })
            // The first item kept its draft; the failed one left no item row
            // behind for deduplication to skip on the retry.
            const afterFailure = await store.listItems({ projectId, limit: 10 })
            expect(afterFailure.map(entry => entry.title)).toEqual(['Item 1'])
            expect(afterFailure[0]?.postId).toBe('generated-2')

            clock.now += 7 * 24 * 60 * 60 * 1000
            const retry = await runtime.pollOnce()
            expect(retry).toMatchObject({ failed: 0, newItems: 1, drafts: 1 })
            const items = await store.listItems({ projectId, limit: 10 })
            expect(items.map(entry => entry.title).sort()).toEqual(['Item 1', 'Item 2'])
            // The retry draws a fresh id pair for the known first item too,
            // so the retried draft lands on generated-8.
            expect(items.map(entry => entry.postId).sort()).toEqual(['generated-2', 'generated-8'])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('never hands a stored non-HTTPS address to the fetcher', async () => {
        const { database, store } = await seed()
        try {
            await store.create({
                id: 'feed-plain',
                projectId,
                url: 'http://example.com/plain.xml',
                title: null,
                createdByActorId: actorId,
                at: 2,
            })
            const calls: string[] = []
            const runtime = runtimeFor(
                store,
                async url => {
                    calls.push(url)
                    return response(200, rss([item('9')]))
                },
                { now: 1_000 }
            )
            const report = await runtime.pollOnce()
            expect(report).toMatchObject({ polled: 1, failed: 1 })
            expect(calls).toEqual(['https://example.com/feed.xml'])
            const refused = await store.get(projectId, 'feed-plain')
            expect(refused?.lastError).toContain('HTTPS')
            expect(
                (await store.listItems({ projectId, limit: 10 })).map(entry => entry.title)
            ).toEqual(['Item 9'])
        } finally {
            await closeTestDatabase(database)
        }
    })
})
