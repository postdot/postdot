import { beforeEach, afterEach, describe, expect, it } from 'bun:test'

import { emptyLinksPage } from '@postdot/core'

import type { DatabaseHandle } from './client'
import { createLinksPageStore } from './links-page-store'
import { createManualStore } from './manual-store'
import { deferForeignKeysSql } from './sql/dialect'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'

const now = 1_800_000_000_000
const day = 86_400_000

let database: DatabaseHandle
let manual: ReturnType<typeof createManualStore>
let store: ReturnType<typeof createLinksPageStore>
let projectId: string

const run = (text: string, ...values: (string | number | null)[]) =>
    database.sql.statement(text).run(...values)

async function createProject(name: string) {
    const created = await manual.createProject({
        workspaceId: await seedTestWorkspace(database),
        name,
        subjectId: 'person',
        displayName: 'Ada',
    })
    return created.project.id
}

beforeEach(async () => {
    database = (await openTestDatabase()).database
    await run(
        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
         values ('person', 'Ada', 'ada@postdot.test', 1, 1, 1)`
    )
    manual = createManualStore(database, { now: () => now })
    store = createLinksPageStore(database)
    projectId = await createProject('Field notes')
})
afterEach(() => closeTestDatabase(database))

async function channel(network: string | null) {
    const created = await manual.createChannel({
        projectId,
        subjectId: 'person',
        name: network ?? 'By hand',
    })
    if (network !== null) {
        const row = await database.sql
            .statement<{ json: string }, [string]>(
                'select profile_json as json from channel_profile_versions where channel_id = ?1'
            )
            .get(created!.id)
        const execution =
            network === 'declarative_http'
                ? {
                      kind: network,
                      contractId: 'own-server',
                      revision: '1',
                      mode: 'postdot_webhook',
                  }
                : { kind: 'built_in', contractId: network, revision: '1' }
        await run(
            'update channel_profile_versions set profile_json = ?1 where channel_id = ?2',
            JSON.stringify({ ...JSON.parse(row!.json), execution }),
            created!.id
        )
    }
    return created!.id
}

interface Published {
    readonly text?: string
    readonly url?: string | null
    readonly content?: Record<string, unknown>
    readonly at?: number
}

/** One post, published on each of these channels. */
async function publish(channelIds: readonly string[], input: Published = {}) {
    const created = await manual.createPost({
        projectId,
        subjectId: 'person',
        sourceContent: { body: { text: input.text ?? 'Hello', format: 'plain_text' }, media: [] },
        publications: channelIds.map(channelId => ({
            channelId,
            deliveryMode: 'manual' as const,
            scheduledAt: now + day,
        })),
    })
    for (const publication of created!.publications) {
        await run(
            `update publications set state = 'published', published_at = ?1,
                published_by_actor_id = created_by_actor_id, external_url = ?2 where id = ?3`,
            input.at ?? now,
            input.url === undefined ? `https://network.example/${publication.id}` : input.url,
            publication.id
        )
        const target = await database.sql
            .statement<{ json: string }, [string]>(
                'select content_json as json from publication_target_revisions where publication_id = ?1'
            )
            .get(publication.id)
        await run(
            'update publication_target_revisions set content_json = ?1 where publication_id = ?2',
            JSON.stringify({ ...JSON.parse(target!.json), ...input.content }),
            publication.id
        )
    }
    return { postId: created!.post.id, publicationIds: created!.publications.map(p => p.id) }
}

const read = (
    channelIds: readonly string[],
    more: { except?: string[]; held?: string; limit?: number } = {}
) =>
    store.posts({
        projectId,
        channelIds,
        except: more.except ?? [],
        held: more.held ?? null,
        limit: more.limit ?? 9,
    })

describe('the posts of a links page', () => {
    // Each of these must stay off the page beside a public post that is on it.
    const kept: Record<string, () => Promise<{ channelIds: string[]; except?: string[] }>> = {
        'followers-only post': async () => {
            const id = await channel('mastodon')
            await publish([id], { content: { visibility: 'private' } })
            return { channelIds: [id] }
        },
        'unlisted post': async () => {
            const id = await channel('mastodon')
            await publish([id], { content: { visibility: 'unlisted' } })
            return { channelIds: [id] }
        },
        'video whose audience was never said': async () => {
            const id = await channel('youtube')
            await publish([id])
            return { channelIds: [id] }
        },
        'post on a closed network': async () => {
            const id = await channel('discord')
            await publish([id])
            return { channelIds: [id] }
        },
        'post sent to a server of one’s own': async () => {
            const id = await channel('declarative_http')
            await publish([id])
            return { channelIds: [id] }
        },
        'post removed from the network': async () => {
            const id = await channel('x')
            const { publicationIds } = await publish([id])
            await run(
                "update publications set remote_removal_state = 'removed' where id = ?1",
                publicationIds[0]!
            )
            return { channelIds: [id] }
        },
        'post whose removal is unclear': async () => {
            const id = await channel('x')
            const { publicationIds } = await publish([id])
            await run(
                "update publications set remote_removal_state = 'ambiguous' where id = ?1",
                publicationIds[0]!
            )
            return { channelIds: [id] }
        },
        'post without an address': async () => {
            const id = await channel(null)
            await publish([id], { url: null })
            return { channelIds: [id] }
        },
        'post of a channel nobody chose': async () => {
            await publish([await channel('x')])
            return { channelIds: [] }
        },
        'hidden post': async () => {
            const id = await channel('x')
            const { postId } = await publish([id])
            return { channelIds: [id], except: [postId] }
        },
        'deleted post': async () => {
            const id = await channel('x')
            const { postId } = await publish([id])
            await run('update posts set deleted_at = ?1 where id = ?2', now, postId)
            return { channelIds: [id] }
        },
        'post of an archived channel': async () => {
            const id = await channel('x')
            await publish([id])
            await run(
                "update channels set state = 'archived', archived_at = ?1 where id = ?2",
                now,
                id
            )
            return { channelIds: [id] }
        },
        'post not published yet': async () => {
            const id = await channel('x')
            const { publicationIds } = await publish([id])
            await run(
                `update publications set state = 'scheduled', published_at = null,
                    published_by_actor_id = null where id = ?1`,
                publicationIds[0]!
            )
            return { channelIds: [id] }
        },
    }
    for (const [name, arrange] of Object.entries(kept))
        it(`never include a ${name}`, async () => {
            const { channelIds, except } = await arrange()
            const open = await channel('bluesky')
            const { postId } = await publish([open], { at: now - day })
            const posts = await read([...channelIds, open], { except })
            expect(posts.map(post => post.postId)).toEqual([postId])
        })

    it('show a post once with every place where it is public', async () => {
        const [x, mastodon, slack] = [
            await channel('x'),
            await channel('mastodon'),
            await channel('slack'),
        ]
        await publish([x, mastodon, slack], { text: 'Everywhere' })
        const [post, ...others] = await read([x, mastodon, slack])
        expect(others).toEqual([])
        expect(post!.text).toBe('Everywhere')
        expect(post!.places.map(place => place.network).sort()).toEqual(['mastodon', 'x'])
    })

    it('are the newest first, after the one held at the top', async () => {
        const id = await channel('x')
        const old = await publish([id], { at: now - 9 * day })
        const middle = await publish([id], { at: now - 2 * day })
        const last = await publish([id], { at: now - day })
        const ids = async (more: Parameters<typeof read>[1]) =>
            (await read([id], more)).map(post => post.postId)
        expect(await ids({ limit: 2 })).toEqual([last.postId, middle.postId])
        expect(await ids({ limit: 2, held: old.postId })).toEqual([old.postId, last.postId])
        expect(await ids({ held: old.postId, except: [old.postId] })).toEqual([
            last.postId,
            middle.postId,
        ])
    })

    it('are found behind more private posts than one read holds', async () => {
        const id = await channel('mastodon')
        const { postId } = await publish([id], { at: now - 90 * day })
        for (let index = 0; index < 65; index += 1)
            await publish([id], { content: { visibility: 'direct' }, at: now - index })
        expect((await read([id], { limit: 3 })).map(post => post.postId)).toEqual([postId])
    })
})

describe('a links page', () => {
    const save = (over: Partial<Parameters<typeof store.save>[0]> = {}) =>
        store.save({
            projectId,
            name: 'field-notes',
            enabled: true,
            publishedAt: now,
            content: emptyLinksPage,
            revision: 0,
            userId: 'person',
            at: now,
            former: null,
            ...over,
        })

    it('is saved on the revision it was read at, and only then', async () => {
        expect(await save()).toBe(true)
        expect(await save({ revision: 1, content: { ...emptyLinksPage, title: 'One' } })).toBe(true)
        expect(await save({ revision: 1, content: { ...emptyLinksPage, title: 'Two' } })).toBe(
            false
        )
        const page = await store.get(projectId)
        expect(page).toMatchObject({ revision: 2, updatedByName: 'Ada', content: { title: 'One' } })
    })

    it('answers to its former name for a while, then gives it back', async () => {
        const other = await createProject('Another')
        const expiresAt = now + 90 * day
        await save()
        await save({
            revision: 1,
            name: 'notes',
            former: { name: 'field-notes', expiresAt },
        })
        expect((await store.open('notes'))?.projectId).toBe(projectId)
        expect(await store.open('field-notes')).toBeNull()
        expect(await store.forwarded('field-notes', now)).toBe('notes')
        expect(await store.nameTaken(other, 'field-notes', now)).toBe(true)
        expect(await store.nameTaken(projectId, 'field-notes', now)).toBe(false)
        expect(await store.forwarded('field-notes', expiresAt)).toBeNull()
        expect(await store.nameTaken(other, 'field-notes', expiresAt)).toBe(false)
    })

    it('is closed while it is off, and while its project is not active', async () => {
        await save()
        await run(
            `insert into resource_lifecycles
                (kind, resource_id, name, state, revision, actor_id, impact_json, updated_at)
             values ('project', ?1, 'Field notes', 'archived', 1, 'person', '{}', 1)`,
            projectId
        )
        expect(await store.open('field-notes')).toBeNull()
        await run('delete from resource_lifecycles')
        expect(await store.open('field-notes')).not.toBeNull()
        await save({ revision: 1, enabled: false })
        expect(await store.open('field-notes')).toBeNull()
    })

    it('goes away with its project, and frees its names', async () => {
        const other = await createProject('Another')
        const page = { ...emptyLinksPage }
        await save({ projectId: other, name: 'another', content: page })
        await save({
            projectId: other,
            name: 'another-one',
            revision: 1,
            former: { name: 'another', expiresAt: now + day },
        })
        await database.sql.transaction(async () => {
            await run(deferForeignKeysSql(database.sql.dialect))
            await run('delete from projects where id = ?1', other)
        })
        expect(await store.get(other)).toBeNull()
        expect(await store.nameTaken(projectId, 'another', now)).toBe(false)
        expect(await store.nameTaken(projectId, 'another-one', now)).toBe(false)
    })

    it('says which channels can feed it', async () => {
        await channel('x')
        await channel('slack')
        const found = await store.channels(projectId)
        expect(found.map(({ network, problem }) => ({ network, problem }))).toEqual([
            { network: 'slack', problem: 'closed_network' },
            { network: 'x', problem: null },
        ])
    })
})
