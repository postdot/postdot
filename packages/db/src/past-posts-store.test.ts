import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import type { PastMessage, PastPost } from '@postdot/core'

import type { DatabaseHandle } from './client'
import { createLinksPageStore } from './links-page-store'
import { createManualStore } from './manual-store'
import { createPastPostsStore } from './past-posts-store'
import { createProjectOverviewStore } from './project-overview-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'

const now = 1_800_000_000_000
const day = 86_400_000

let database: DatabaseHandle
let manual: ReturnType<typeof createManualStore>
let store: ReturnType<typeof createPastPostsStore>
let projectId: string

const run = (text: string, ...values: (string | number | null)[]) =>
    database.sql.statement(text).run(...values)
const all = <Row>(text: string, ...values: string[]) =>
    database.sql.statement<Row, string[]>(text).all(...values)

beforeEach(async () => {
    database = (await openTestDatabase()).database
    await run(
        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
         values ('person', 'Ada', 'ada@postdot.test', 1, 1, 1)`
    )
    manual = createManualStore(database, { now: () => now })
    store = createPastPostsStore(database)
    const created = await manual.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Field notes',
        subjectId: 'person',
        displayName: 'Ada',
    })
    projectId = created.project.id
    await run(
        `insert into project_user_grants (id, project_id, user_id, role, created_at, updated_at)
         values ('grant', ?1, 'person', 'owner', 1, 1)`,
        projectId
    )
})
afterEach(() => closeTestDatabase(database))

async function channel(network: string) {
    const created = await manual.createChannel({ projectId, subjectId: 'person', name: network })
    const [row] = await all<{ json: string }>(
        'select profile_json as json from channel_profile_versions where channel_id = ?1',
        created!.id
    )
    await run(
        'update channel_profile_versions set profile_json = ?1 where channel_id = ?2',
        JSON.stringify({
            ...JSON.parse(row!.json),
            execution: { kind: 'built_in', contractId: network, revision: '1' },
        }),
        created!.id
    )
    await run("update channels set execution_mode = 'automatic' where id = ?1", created!.id)
    return created!.id
}

const message = (id: string, change: Partial<PastMessage> = {}): PastMessage => ({
    externalId: id,
    externalUrl: `https://social.example/${id}`,
    title: null,
    text: `Message ${id}`,
    publishedAt: now - 5 * day,
    visibility: 'public',
    repost: false,
    quote: false,
    replyTo: null,
    pictures: [],
    video: false,
    options: {},
    metrics: {},
    ...change,
})
const post = (first: PastMessage, replies: PastMessage[] = []): PastPost => ({ first, replies })

const start = (channelId: string, more: { since?: number | null; at?: number } = {}) =>
    store.start({
        projectId,
        channelId,
        userId: 'person',
        range: 'all',
        since: more.since ?? null,
        copyPictures: true,
        maxReads: 1_000,
        at: more.at ?? now,
    })
const claim = async (token = 'one', at = now) => {
    const taken = await store.claim({ token, at, leaseMs: 60_000, limit: 2 })
    return taken === null ? null : { importId: taken.id, token }
}
const keep = (held: { importId: string; token: string }, kept: PastPost, at = now) =>
    store.keep(held, {
        post: kept,
        first: { text: kept.first.text, media: [] },
        replies: kept.replies.map(reply => ({ text: reply.text, media: [] })),
        provider: 'mastodon',
        provenance: 'test',
        missed: 0,
        at,
    })

/** Brings these posts to a channel, from the first to the last. */
async function bring(channelId: string, ...posts: PastPost[]) {
    await start(channelId)
    const held = (await claim())!
    const results = []
    for (const item of posts) results.push(await keep(held, item))
    await store.finish(held, null, now)
    return results
}

describe('an imported post', () => {
    it('is a published post with its own date, address and counts', async () => {
        const id = await channel('mastodon')
        await bring(id, post(message('1', { metrics: { favourites_count: 7 } })))
        const listed = await manual.listPublicationSummaries(projectId, 'person')
        expect(listed).toMatchObject([
            {
                state: 'published',
                publishedAt: now - 5 * day,
                externalId: '1',
                externalUrl: 'https://social.example/1',
                importedAt: now,
                reviewState: 'compatible',
            },
        ])
        const counts = await all<{ value: number; at: number }>(
            'select value, fetched_at as at from provider_analytics_observations where project_id = ?1',
            projectId
        )
        expect(counts.map(row => [Number(row.value), Number(row.at)])).toEqual([[7, now]])
    })

    it('is held once by its channel, whoever brought it', async () => {
        const id = await channel('mastodon')
        expect(await bring(id, post(message('1')))).toEqual(['brought'])
        expect(await bring(id, post(message('1')), post(message('2')))).toEqual([
            'already_here',
            'brought',
        ])
        const known = await store.known(id, [message('1'), message('3')], now)
        expect([...known.keys()]).toEqual(['1'])
        const byAddress = await store.known(
            id,
            [message('other', { externalUrl: 'https://social.example/2' })],
            now + 1
        )
        expect(byAddress.get('other')).toBe('before')
    })

    it('joins the same post of another channel, and never one of its own channel', async () => {
        const mastodon = await channel('mastodon')
        const bluesky = await channel('bluesky')
        const said = 'The new issue is out! https://example.com/issue'
        await bring(mastodon, post(message('1', { text: `${said} #press` })))
        const near = { text: said, publishedAt: now - 5 * day + 1_000 }
        expect(
            await bring(
                bluesky,
                post(message('a', near)),
                post(message('b', near)),
                post(message('c', { text: 'The new issue is out' }))
            )
        ).toEqual(['joined', 'brought', 'brought'])
        const posts = await all('select id from posts where project_id = ?1', projectId)
        expect(posts).toHaveLength(3)
    })

    it('waits for nobody and counts in no delivery', async () => {
        const id = await channel('mastodon')
        await bring(id, post(message('1', { publishedAt: now - 1_000 })))
        const [summary] = await createProjectOverviewStore(database).getSummaries([projectId], now)
        expect(summary).toMatchObject({
            failedCount: 0,
            uncertainCount: 0,
            needsReviewCount: 0,
            publishedLast7DaysCount: 0,
        })
        expect(await manual.listDueManualPublications(projectId, 'person')).toEqual([])
    })

    it('stays off the links page unless everybody can read it on the network', async () => {
        const id = await channel('bluesky')
        await bring(
            id,
            post(message('1')),
            post(message('2', { visibility: 'restricted', publishedAt: now - 6 * day }))
        )
        const shown = await createLinksPageStore(database).posts({
            projectId,
            channelIds: [id],
            except: [],
            held: null,
            limit: 9,
        })
        expect(shown.map(item => item.text)).toEqual(['Message 1'])
    })
})

describe('an import', () => {
    it('writes one line in the activity, whatever it brought', async () => {
        const id = await channel('mastodon')
        const events = () =>
            all<{ action: string; json: string }>(
                `select action, metadata_json as json from audit_events
                 where project_id = ?1 and action like '%past_posts%' or action like 'post.%'
                    or action like 'publication.%' order by sequence`,
                projectId
            )
        await bring(id, post(message('1')), post(message('2')))
        await bring(id, post(message('1')))
        const told = await events()
        expect(told.map(event => event.action)).toEqual(['channel.past_posts_imported'])
        expect(JSON.parse(told[0]!.json)).toMatchObject({ count: 2 })
    })

    it('is alone on its channel, and two at most are read at once', async () => {
        const ids = [await channel('mastodon'), await channel('bluesky'), await channel('misskey')]
        for (const id of ids) expect((await start(id)).kind).toBe('started')
        expect((await start(ids[0]!)).kind).toBe('already_running')
        expect(await claim('one')).not.toBeNull()
        expect(await claim('two')).not.toBeNull()
        expect(await claim('three')).toBeNull()
        expect(await claim('three', now + 61_000)).not.toBeNull()
    })

    it('goes on from its cursor after a stop, and a late writer is refused', async () => {
        const id = await channel('mastodon')
        await start(id)
        const held = (await claim())!
        await keep(held, post(message('9')))
        await store.turnPage(held, {
            cursor: 'after-9',
            waiting: [message('8')],
            read: 40,
            leftOut: 3,
            alreadyHere: 0,
            at: now,
            leaseExpiresAt: now + 60_000,
        })
        expect(await store.stop(projectId, id, now)).toBe(true)
        expect(await keep(held, post(message('7')))).toBe('lost')
        expect(await store.renew(held, now + 60_000)).toBe(false)

        await start(id, { at: now + day })
        expect(await store.get(projectId, id)).toMatchObject({
            state: 'queued',
            cursor: 'after-9',
            brought: 1,
            leftOut: 3,
            waiting: [{ externalId: '8' }],
        })
    })

    it('forgets its place when the channel publishes to another account', async () => {
        const id = await channel('mastodon')
        await start(id)
        const held = (await claim())!
        await store.turnPage(held, {
            cursor: 'after-9',
            waiting: [],
            read: 1,
            leftOut: 0,
            alreadyHere: 0,
            at: now,
            leaseExpiresAt: now + 60_000,
        })
        await run(
            'update channels set destination_revision = destination_revision + 1 where id = ?1',
            id
        )
        expect(await keep(held, post(message('1')))).toBe('channel_changed')
        await store.finish(held, 'channel_changed', now)
        await start(id)
        expect((await store.get(projectId, id))!.cursor).toBeNull()
    })
})

describe('undoing it', () => {
    const publicationOf = async (externalId: string) =>
        (
            await all<{ id: string; postId: string }>(
                'select id, post_id as "postId" from publications where external_id = ?1',
                externalId
            )
        )[0]!

    it('keeps what somebody worked on, and says how many', async () => {
        const id = await channel('mastodon')
        await bring(id, ...['1', '2', '3'].map(item => post(message(item))))
        const { postId } = await publicationOf('2')
        await run('update posts set updated_at = updated_at + 1 where id = ?1', postId)
        expect(await store.removable(projectId, id)).toEqual({ removes: 2, keeps: 1 })
        const undone = await store.undo({ projectId, channelId: id, limit: 50 })
        expect(undone.removed).toBe(2)
        const left = await manual.listPublicationSummaries(projectId, 'person')
        expect(left!.map(item => item.externalId)).toEqual(['2'])
    })

    it('takes away one channel of a post and leaves the others', async () => {
        const mastodon = await channel('mastodon')
        const bluesky = await channel('bluesky')
        await bring(mastodon, post(message('1', { text: 'Same words' })))
        await bring(bluesky, post(message('a', { text: 'Same words' })))
        const { postId } = await publicationOf('1')
        await run('update posts set updated_at = updated_at + 1 where id = ?1', postId)
        expect(await store.removable(projectId, bluesky)).toEqual({ removes: 1, keeps: 0 })
        await store.undo({ projectId, channelId: bluesky, limit: 50 })
        const left = await manual.listPublicationSummaries(projectId, 'person')
        expect(left!.map(item => item.externalId)).toEqual(['1'])
    })
})
