import { afterEach, describe, expect, it } from 'bun:test'

import type { PastMessage } from '@postdot/core'
import {
    createAgenticAutomationStore,
    createNotificationStore,
    createPersonalNotificationStore,
    createSecretCipher,
    createWebhookStore,
} from '@postdot/db'
import { closeTestDatabase } from '@postdot/db/testing'
import { mastodonChannelProfile } from '@postdot/mastodon'

import { createWebhookDeliveryRuntime } from '../webhooks/runtime'
import {
    day,
    pagedReader,
    pastMessage,
    pastPostsFixture,
    type PastPostsFixture,
} from './past-posts-fixture'

let f: PastPostsFixture
let pages: PastMessage[][]
afterEach(() => closeTestDatabase(f.database))

const network = pagedReader('mastodon', () => pages)

async function begin(given: PastMessage[][], app: Parameters<typeof pastPostsFixture>[1] = {}) {
    pages = given
    network.asked.length = 0
    network.fail()
    f = await pastPostsFixture([network.reader], app)
    return f.connect({
        network: 'mastodon',
        profile: mastodonChannelProfile,
        endpointUrl: 'https://social.example',
    })
}
const ids = async () => (await f.posts()).map(post => post.externalId)
const own = (externalId: string) => ({ replyTo: { externalId, own: true } })

describe('an import', () => {
    it('brings what the author said, page after page, a thread as one post', async () => {
        const { channelId } = await begin([
            [
                pastMessage(9),
                pastMessage(8, { repost: true }),
                pastMessage(7, own('5')),
                pastMessage(6, { replyTo: { externalId: '1', own: false } }),
            ],
            [pastMessage(5), pastMessage(4, { visibility: 'direct' })],
        ])
        await f.start(channelId)
        await f.engine().settle()
        expect(await ids()).toEqual(['9', '5'])
        const status = await f.status(channelId)
        expect(status.import).toMatchObject({
            state: 'completed',
            brought: 2,
            leftOut: 3,
            read: 6,
            alreadyHere: 0,
        })
        const thread = (await f.posts())[1]!
        const editor = await f.manual.getPublicationEditorState(f.projectId, thread.id, f.owner.id)
        expect(editor!.draft.content.thread).toEqual([{ text: 'Message 7' }])
    })

    it('adds only what is new the second time, and stops where it had been', async () => {
        const old = (id: number) =>
            pastMessage(id, { publishedAt: 1_800_000_000_000 - (10 - id) * day })
        const { channelId } = await begin([[old(5)], [old(4)], [old(3)]])
        await f.start(channelId)
        await f.engine().settle()
        f.wait(3 * day)
        pages = [[pastMessage(9, { publishedAt: f.now() - 1_000 })], ...pages]
        network.asked.length = 0
        await f.start(channelId)
        await f.engine().settle()
        expect(await ids()).toEqual(['9', '5', '4', '3'])
        expect(network.asked.map(page => page.cursor)).toEqual([null, '1'])
        expect((await f.status(channelId)).import).toMatchObject({ brought: 1, alreadyHere: 1 })
    })

    it('stops at the beginning of the range', async () => {
        const { channelId } = await begin([
            [pastMessage(9)],
            [pastMessage(8, { publishedAt: 1_800_000_000_000 - 200 * day })],
            [pastMessage(7, { publishedAt: 1_800_000_000_000 - 300 * day })],
        ])
        await f.start(channelId, { range: '3_months' })
        await f.engine().settle()
        expect(await ids()).toEqual(['9'])
        expect(network.asked).toHaveLength(2)
    })

    it('copies four pictures of a message at most, and says which were refused', async () => {
        const picture = (name: string) => ({ url: `https://img/${name}`, description: null })
        const many = ['a', 'b', 'missing', 'd', 'e'].map(picture)
        const { channelId } = await begin([[pastMessage(9, { pictures: many })]])
        await f.start(channelId)
        await f.engine().settle()
        expect(f.copies).toEqual(['a', 'b', 'd'].map(name => `https://img/${name}`))
        expect((await f.status(channelId)).import).toMatchObject({ pictures: 3, picturesMissed: 1 })
        expect(f.released).toEqual([])
    })

    it('copies none when it is not wanted', async () => {
        const pictures = [{ url: 'https://img/a', description: null }]
        const { channelId } = await begin([[pastMessage(9, { pictures })]])
        await f.start(channelId, { copyPictures: false })
        await f.engine().settle()
        expect(f.copies).toEqual([])
        expect(await ids()).toEqual(['9'])
    })
})

describe('what interrupts it', () => {
    it('waits as long as the network asks, then goes on from the same page', async () => {
        const { channelId } = await begin([[pastMessage(5)], [pastMessage(4)]])
        await f.start(channelId)
        let asked = 0
        network.fail(() =>
            ++asked === 1
                ? { kind: 'page', messages: pages[0]!, cursor: '1', read: 1 }
                : { kind: 'pause', until: f.now() + 60_000 }
        )
        await f.engine().settle()
        expect((await f.status(channelId)).import).toMatchObject({
            state: 'running',
            resumeAt: f.now() + 60_000,
            brought: 1,
        })
        network.fail()
        await f.engine().settle()
        expect(await ids()).toEqual(['5'])
        f.wait(60_000)
        await f.engine().settle()
        expect(await ids()).toEqual(['5', '4'])
        expect(network.asked.at(-1)!.cursor).toBe('1')
    })

    it('gives up on a silent network after several tries, and the next run finishes', async () => {
        const { channelId } = await begin([[pastMessage(5)], [pastMessage(4)]])
        await f.start(channelId)
        network.fail(() => ({ kind: 'again', problem: 'unavailable' }))
        for (let at = 0; at < 6; at += 1) {
            await f.engine().settle()
            f.wait(2 * 60 * 60_000)
        }
        expect((await f.status(channelId)).import).toMatchObject({
            state: 'failed',
            problem: 'unavailable',
        })
        network.fail()
        await f.start(channelId)
        await f.engine().settle()
        expect(await ids()).toEqual(['5', '4'])
    })

    it('goes on after a server that disappeared, without doubling a post', async () => {
        const { channelId } = await begin([[pastMessage(5), pastMessage(4)]])
        await f.start(channelId)
        // The server wrote one post, copied a picture for the next one, and was gone.
        const taken = (await f.store.claim({
            token: 'gone',
            at: f.now(),
            leaseMs: 60_000,
            limit: 2,
        }))!
        const claim = { importId: taken.id, token: 'gone' }
        await f.store.keep(claim, {
            post: { first: pastMessage(5), replies: [] },
            first: { text: 'Message 5', media: [] },
            replies: [],
            provider: 'mastodon',
            provenance: 'test',
            missed: 0,
            at: f.now(),
        })
        await f.store.holdAssets(claim, ['loose'])
        await f.engine().settle()
        expect(await ids()).toEqual(['5'])
        f.wait(61_000)
        await f.engine().settle()
        expect(await ids()).toEqual(['5', '4'])
        expect(f.released).toEqual(['loose'])
        expect((await f.status(channelId)).import).toMatchObject({ brought: 2, alreadyHere: 0 })
    })

    it('stops for a revoked authorization, and finishes once it is given again', async () => {
        const { channelId, credentialId } = await begin([[pastMessage(5)], [pastMessage(4)]])
        const revoke = (state: string) =>
            f.database.sql
                .statement('update publisher_credentials set state = ?1 where id = ?2')
                .run(state, credentialId)
        await f.start(channelId)
        network.fail(() => ({ kind: 'refused', problem: 'reconnect' }))
        await f.engine().settle()
        await revoke('reconnect_required')
        expect((await f.status(channelId)).import).toMatchObject({
            state: 'failed',
            problem: 'reconnect',
        })
        expect(await f.start(channelId).catch(error => error.code)).toBe('past_posts_unavailable')
        await revoke('active')
        network.fail()
        await f.start(channelId)
        await f.engine().settle()
        expect(await ids()).toEqual(['5', '4'])
    })

    it('ends when the person who asked may no longer write in the project', async () => {
        const { channelId } = await begin([[pastMessage(5)]])
        await f.start(channelId)
        await f.database.sql
            .statement("update project_user_grants set role = 'viewer' where project_id = ?1")
            .run(f.projectId)
        await f.database.sql.statement("update member set role = 'member'").run()
        await f.engine().settle()
        expect(await f.store.get(f.projectId, channelId)).toMatchObject({
            state: 'failed',
            problem: 'forbidden',
        })
    })

    it('keeps what arrived when it is stopped', async () => {
        const { channelId } = await begin([[pastMessage(5)], [pastMessage(4)]])
        await f.start(channelId)
        let asked = 0
        network.fail(() =>
            ++asked === 1
                ? { kind: 'page', messages: pages[0]!, cursor: '1', read: 1 }
                : { kind: 'pause', until: null }
        )
        await f.engine().settle()
        await f.service.stop(f.owner.id, f.projectId, channelId)
        network.fail()
        await f.engine().settle()
        expect(await ids()).toEqual(['5'])
        expect((await f.status(channelId)).import!.state).toBe('stopped')
    })
})

describe('a network that bills what is read', () => {
    it('names its maximum first, and never reads more', async () => {
        const billed = { ...network.reader, billed: true as const }
        pages = [[pastMessage(9), pastMessage(8)], [pastMessage(7)], [pastMessage(6)]]
        network.asked.length = 0
        network.fail()
        f = await pastPostsFixture([billed])
        const { channelId } = await f.connect({
            network: 'mastodon',
            profile: mastodonChannelProfile,
            endpointUrl: 'https://social.example',
        })
        expect(await f.start(channelId).catch(error => error.code)).toBe(
            'past_posts_maximum_required'
        )
        await f.start(channelId, { maximum: 3 })
        await f.engine().settle()
        expect(network.asked.map(page => page.limit)).toEqual([3, 1])
        expect(await ids()).toEqual(['9', '8', '7'])

        await f.start(channelId, { maximum: 5 })
        await f.engine().settle()
        expect(network.asked.at(-1)!.cursor).toBe('2')
        expect(await ids()).toEqual(['9', '8', '7', '6'])
    })
})

describe('nobody is told', () => {
    it('sends no notification, no webhook, and wakes no automation', async () => {
        const woken: string[] = []
        const written = { createdAt: 0 }
        const { channelId } = await begin([[pastMessage(5), pastMessage(4)]], {
            app: {
                automations: {
                    triggerEvent: async event => {
                        woken.push(event.eventId)
                        return []
                    },
                },
                mastodonCommentsReader: {
                    async getPostThread(reference) {
                        const comment = (id: string, createdAt: number) => ({
                            uri: `https://social.example/api/v1/statuses/${id}`,
                            parentUri: reference.rootUri,
                            depth: 0,
                            authorHandle: 'reader@social.example',
                            text: `Comment ${id}`,
                            createdAt,
                            externalUrl: `https://social.example/web/statuses/${id}`,
                        })
                        return {
                            kind: 'available',
                            requestedUri: reference.rootUri,
                            truncated: false,
                            comments: [
                                comment('100', 1_000),
                                ...(written.createdAt === 0
                                    ? []
                                    : [comment('200', written.createdAt)]),
                            ],
                        }
                    },
                },
            },
        })
        const cipher = createSecretCipher({
            domain: 'postdot.test',
            key: new Uint8Array(32).fill(9),
            keyId: 'test',
        })
        const webhooks = createWebhookStore(f.database, { cipher: f.publisher.webhookSecretCipher })
        const subscription = await webhooks.create({
            projectId: f.projectId,
            subjectId: f.owner.id,
            url: 'https://hooks.example/in',
            events: ['post.created', 'publication.published', 'publication.scheduled'],
        })
        expect(subscription).not.toBeNull()
        const automations = createAgenticAutomationStore(f.database)
        const automation = await automations.createAutomation({
            projectId: f.projectId,
            ownerUserId: f.owner.id,
            name: 'Answer',
            instructions: 'Answer it',
            triggerKind: 'event',
            eventKind: 'comment_received',
        })
        const sent: unknown[] = []
        const delivery = createWebhookDeliveryRuntime({
            database: f.database,
            cipher: f.publisher.webhookSecretCipher,
            sender: async input => {
                sent.push(input)
                return { ok: true, responseStatus: 200, durationMs: 1, responseExcerpt: null }
            },
        })

        await f.start(channelId)
        await f.engine().settle()
        expect(await ids()).toHaveLength(2)

        const dispatched = await delivery.dispatchProject(f.projectId)
        expect(sent).toEqual([])
        // The journal was read, and the one line it holds is not for webhooks.
        expect(dispatched.subscriptions[0]).toMatchObject({ delivered: 0, failed: 0 })
        const after = await f.owner.call(`/api/projects/${f.projectId}/posts`, 'POST', {
            title: 'Written here',
            sourceContent: { body: { text: 'Written here', format: 'plain_text' }, media: [] },
            publications: [{ channelId }],
        })
        expect(after.status).toBe(201)
        await delivery.dispatchProject(f.projectId)
        expect(sent).toHaveLength(1)
        const notifications = createNotificationStore(f.database)
        await notifications.project(f.projectId)
        expect((await notifications.listForUser({ userId: f.owner.id })).items).toEqual([])
        const personal = createPersonalNotificationStore(f.database, {
            cipher,
            channelIds: ['email'],
            emailChannelId: 'email',
        })
        await personal.project(f.projectId)
        expect(await personal.listDeliveries(f.owner.id)).toEqual([])
        expect(await automations.listAutomationRuns(automation.id)).toEqual([])

        // Reading its comments later wakes nothing for what was said before the import.
        const [post] = await f.posts()
        const refresh = () =>
            f.owner.call(
                `/api/projects/${f.projectId}/publications/${post!.id}/comments/refresh`,
                'POST',
                {}
            )
        expect((await refresh()).status).toBe(200)
        expect(woken).toEqual([])
        written.createdAt = f.now() + 1_000
        await refresh()
        expect(woken).toHaveLength(1)
    })
})
