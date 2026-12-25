import { afterEach, beforeEach, expect, test } from 'bun:test'

import { closeTestDatabase } from '@postdot/db/testing'
import { mastodonChannelProfile } from '@postdot/mastodon'

import {
    pagedReader,
    pastMessage,
    pastPostsFixture,
    type PastPostsFixture,
} from '../past-posts/past-posts-fixture'

let f: PastPostsFixture
let channelId: string
const network = pagedReader('mastodon', () => [[pastMessage(5), pastMessage(4)]])
const path = (id = channelId) => `/api/projects/${f.projectId}/channels/${id}/past-posts`
const code = async (response: Response) =>
    ((await response.json()) as { error: { code: string } }).error.code

beforeEach(async () => {
    f = await pastPostsFixture([network.reader], {
        app: { pastPosts: { readers: [network.reader] } },
    })
    channelId = (
        await f.connect({
            network: 'mastodon',
            profile: mastodonChannelProfile,
            endpointUrl: 'https://social.example',
        })
    ).channelId
})
afterEach(() => closeTestDatabase(f.database))

test('an import is asked for, followed and undone', async () => {
    const before = await f.owner.call(path())
    expect(before.status).toBe(200)
    expect(await before.json()).toMatchObject({
        available: true,
        billed: false,
        import: null,
        imported: 0,
    })

    const started = await f.owner.call(path(), 'POST', { range: 'all' })
    expect(started.status).toBe(200)
    expect(await started.json()).toMatchObject({ import: { state: 'queued', copyPictures: true } })
    expect(await code(await f.owner.call(path(), 'POST', { range: 'all' }))).toBe(
        'past_posts_running'
    )
    expect(await code(await f.owner.call(path(), 'DELETE'))).toBe('past_posts_running')

    await f.engine().settle()
    const after = (await (await f.owner.call(path())).json()) as object
    expect(after).toMatchObject({
        import: { state: 'completed', brought: 2, more: false },
        imported: 2,
        removes: 2,
        keeps: 0,
    })
    const list = await f.owner.call(`/api/projects/${f.projectId}/past-posts`)
    expect(await list.json()).toMatchObject({
        channels: [{ channelId, imported: 2, import: { state: 'completed' } }],
    })
    // Where the reading is, and who may write, stay on the server.
    expect(JSON.stringify(after)).not.toMatch(/cursor|token|waiting/i)

    const undone = await f.owner.call(path(), 'DELETE')
    expect(await undone.json()).toEqual({ removed: 2, kept: 0 })
    expect(await f.posts()).toEqual([])
})

test('a reader follows an import and cannot ask for one; a stranger sees nothing', async () => {
    const reader = await f.person('reader')
    await f.database.sql
        .statement("update member set role = 'member' where user_id = ?1")
        .run(reader.id)
    await f.access.grantProjectUserAccess({
        projectId: f.projectId,
        userId: reader.id,
        role: 'viewer',
    })
    expect((await reader.call(path())).status).toBe(200)
    for (const [method, suffix] of [
        ['POST', ''],
        ['POST', '/stop'],
        ['DELETE', ''],
    ] as const)
        expect(
            (
                await reader.call(
                    path() + suffix,
                    method,
                    suffix === '' && method === 'POST' ? { range: 'all' } : undefined
                )
            ).status
        ).toBe(403)

    const stranger = await f.person('stranger')
    await f.database.sql
        .statement("update member set role = 'member' where user_id = ?1")
        .run(stranger.id)
    expect((await stranger.call(path())).status).toBeOneOf([403, 404])
    expect((await f.owner.call(path('unknown'))).status).toBe(404)
})

test('a channel that cannot be read says why', async () => {
    const byHand = (await f.manual.createChannel({
        projectId: f.projectId,
        subjectId: f.owner.id,
        name: 'By hand',
    }))!
    const answer = await f.owner.call(path(byHand.id))
    expect(await answer.json()).toMatchObject({ available: false })
    expect(await code(await f.owner.call(path(byHand.id), 'POST', { range: 'all' }))).toBe(
        'past_posts_unavailable'
    )
})
