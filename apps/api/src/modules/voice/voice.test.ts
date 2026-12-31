import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import type { PostVersions, VoiceNote } from '@postdot/core'
import { createPostVersionsStore } from '@postdot/db'

import { openDotWorld, type DotWorld, type Reply, type Seen } from '../dots/life-fixture'

/** One choice among versions, and what a project keeps of how it speaks (ADR-121). */

let world: DotWorld
let garden: { id: string; channel: string }
let dotId: string

const pump = [
    {
        name: 'Sober',
        text: 'A free pump now stands in front of the workshop, day and night.',
    },
    {
        name: 'Deadpan',
        text: 'We have hired a colleague who works nights, never frowns and only knows how to blow. It is a pump.',
    },
    {
        name: 'Story',
        text: 'She came to sell us her bike because it would not roll. Two tours of the square later, she kept it.',
    },
]
const settle = () => world.server.life.settled()
const http = (method: string, path: string, body?: unknown, cookie = world.ada.cookie) =>
    world.server.request(cookie, method, `/api/projects/${garden.id}${path}`, body)
const blocks = async () =>
    (await world.server.life.lines(world.ada.id, dotId)).lines.flatMap(line =>
        line.block === null ? [] : [JSON.parse(line.block) as Record<string, string>]
    )
const say = async (text: string) => {
    await world.server.life.write(world.ada.id, dotId, text)
    await settle()
}
const once =
    (call: string, args: () => Record<string, unknown>) =>
    (seen: Seen): Reply =>
        seen.results.length === 0 ? { call, args: args() } : 'Here.'
const posts = async () =>
    (await http('GET', '/publications?limit=100')).body.publications as {
        id: string
        state: string
    }[]
const textOf = async (publication: string) =>
    (await world.manual.getPublicationEditorState(garden.id, publication, world.ada.id))!.draft
        .content as Record<string, unknown>

async function propose(subject = 'The pump', versions = pump): Promise<PostVersions> {
    const made = await http('POST', '/post-versions', {
        subject,
        channels: ['Rainfall News'],
        versions,
    })
    expect(made.status).toBe(201)
    return made.body
}
const take = (set: PostVersions, number: number, more: object = {}, cookie?: string) =>
    http(
        'POST',
        `/post-versions/${set.id}/take`,
        { versions: [number], revision: set.revision, ...more },
        cookie
    )
const read = async (id: string): Promise<PostVersions> =>
    (await http('GET', `/post-versions/${id}`)).body

beforeEach(async () => {
    world = await openDotWorld()
    garden = await world.project('Rainfall', world.ada, true)
    world.mind = () => 'Hello.'
    dotId = (
        await world.server.life.create(world.ada.id, {
            name: 'Jo',
            face: 'moss',
            projects: [garden.id],
        })
    ).id
    await settle()
    world.seen.length = 0
})
afterEach(async () => {
    await world.close()
    expect(world.errors).toEqual([])
})

describe('versions of one post', () => {
    test('only what is taken becomes a draft, and another one takes its place', async () => {
        world.mind = once('propose_versions', () => ({
            project: 'Rainfall',
            subject: 'The pump',
            channels: ['Rainfall News'],
            news: 'A free pump',
            versions: pump.map(version => ({ tells: 'a fact', ...version })),
        }))
        await say('Give me several proposals about the pump')
        const [block] = await blocks()
        expect(block).toMatchObject({ kind: 'versions' })
        expect(await posts()).toEqual([])

        const open = await read(block!.versionsId!)
        expect(open).toMatchObject({ state: 'open', chosen: null })
        const taken: PostVersions = (await take(open, 2)).body
        expect(taken).toMatchObject({ state: 'taken', chosen: 1 })
        const publication = taken.channels[0]!.publicationId!
        expect(JSON.stringify(await textOf(publication))).toContain('works nights')

        const changed: PostVersions = (await take(taken, 1)).body
        expect(changed).toMatchObject({ state: 'taken', chosen: 0 })
        expect(changed.channels[0]!.publicationId).toBe(publication)
        expect(JSON.stringify(await textOf(publication))).toContain('day and night')
        expect(await posts()).toHaveLength(1)
    })

    test('writing another proposal into the draft switches the choice without losing the first', async () => {
        const taken: PostVersions = (await take(await propose(), 1)).body
        world.mind = once('edit_draft', () => ({
            project: 'Rainfall',
            post: taken.postId,
            text: pump[2]!.text,
        }))
        await say('The third one instead')
        expect(JSON.stringify(await textOf(taken.channels[0]!.publicationId!))).toContain(
            'Two tours'
        )
        const switched = await read(taken.id)
        expect(switched.chosen).toBe(2)
        expect(switched.versions[0]).toEqual(taken.versions[0])
    })

    test('what they changed by hand is still there when they come back to it', async () => {
        const taken: PostVersions = (await take(await propose(), 1)).body
        const id = taken.channels[0]!.publicationId!
        const editor = (await world.manual.getPublicationEditorState(garden.id, id, world.ada.id))!
        await http('PATCH', `/publications/${id}/draft`, {
            expectedRevision: editor.draft.revision,
            targetContent: { ...editor.draft.content, body: 'My own words about the pump.' },
        })
        expect((await read(taken.id)).edited).toBe(true)
        const other: PostVersions = (await take(await read(taken.id), 2)).body
        const back: PostVersions = (await take(other, 1)).body
        expect(Object.values(back.versions[0]!.texts)).toEqual(['My own words about the pump.'])
        expect(JSON.stringify(await textOf(id))).toContain('My own words')
    })

    test('a planned post keeps its date with another version; a public one is only read', async () => {
        const taken: PostVersions = (await take(await propose(), 1)).body
        const [channel] = taken.channels
        const planned = await http('POST', `/post-versions/${taken.id}/plan`, {
            revision: taken.revision,
            times: { [channel!.id]: channel!.scheduledAt },
        })
        expect(planned.body).toMatchObject({ state: 'planned' })
        const other = (await take(planned.body, 3)).body as PostVersions
        expect(other).toMatchObject({ state: 'planned', chosen: 2 })
        expect(other.channels[0]!.scheduledAt).toBe(channel!.scheduledAt)

        // Published while the versions were still open on another screen.
        await world.manual.publishManualPublication({
            projectId: garden.id,
            publicationId: channel!.publicationId!,
            subjectId: world.ada.id,
        })
        const late = await take(other, 1)
        expect(late).toMatchObject({
            status: 409,
            body: { error: { code: 'versions_published' } },
        })
        expect(await read(taken.id)).toMatchObject({ state: 'published', chosen: 2 })
    })

    test('refusing takes the draft away and leaves the versions', async () => {
        const taken: PostVersions = (await take(await propose(), 1)).body
        const left = await http('POST', `/post-versions/${taken.id}/leave`, {})
        expect(left.body).toMatchObject({ state: 'left', chosen: null })
        expect(await posts()).toEqual([])
        expect((await take(left.body, 2)).body).toMatchObject({ state: 'taken', chosen: 1 })
        expect(await posts()).toHaveLength(1)
    })

    test('a draft that was there before stays when none of its other versions suits', async () => {
        const publication = await world.post(garden, 'The pump is here.')
        const set = (
            await http('POST', '/post-versions', {
                subject: 'The pump',
                channels: [],
                versions: pump,
                publication,
            })
        ).body as PostVersions
        const taken: PostVersions = (await take(set, 2)).body
        expect(taken.channels[0]!.publicationId).toBe(publication)
        await http('POST', `/post-versions/${set.id}/leave`, {})
        expect((await posts()).map(({ id }) => id)).toEqual([publication])
    })

    test('two people choose at once: one choice, one draft', async () => {
        const bob = await world.signUp('Bob')
        await world.access.grantProjectUserAccess({
            projectId: garden.id,
            userId: bob.id,
            role: 'editor',
        })
        const set = await propose()
        const answers = await Promise.all([take(set, 1), take(set, 2, {}, bob.cookie)])
        expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 409])
        const { chosen } = answers.find(({ status }) => status === 200)!.body as PostVersions
        expect(await read(set.id)).toMatchObject({ state: 'taken', chosen })
        expect(await posts()).toHaveLength(1)
    })

    test('a choice cut by a restart is finished by the next one, without a second post', async () => {
        const set = await propose()
        const store = createPostVersionsStore(world.database)
        const wanted = { chosen: 0, texts: set.versions[0]!.texts, way: 'sober' }
        // The server made the post, then stopped before it could write down which one.
        await take(set, 1)
        await store.release(set.id)
        await world.database.sql
            .statement(
                `update post_versions set publications = '{}', post_id = null, chosen = null,
                    chosen_at = null`
            )
            .run()
        const { revision } = await read(set.id)
        await store.claim(garden.id, set.id, revision, wanted, world.clock, world.clock + 60_000)
        const now = await read(set.id)
        expect((await take(now, 2)).status).toBe(409)
        world.clock += 61_000
        const done = await take(now, 2)
        expect(done.body).toMatchObject({ state: 'taken', chosen: 1 })
        expect(await posts()).toHaveLength(1)
        expect(JSON.stringify(await textOf((await posts())[0]!.id))).toContain('works nights')
    })

    test('versions that say the same thing are refused once, then only what differs is shown', async () => {
        const close = [
            pump[0]!,
            { name: 'Warm', text: `${pump[0]!.text} See you there!` },
            pump[2]!,
        ]
        const body = { subject: 'The pump', channels: ['Rainfall News'], versions: close }
        const first = await http('POST', '/post-versions', body)
        expect(first).toMatchObject({
            status: 422,
            body: { error: { code: 'versions_too_close' } },
        })
        const second = await http('POST', '/post-versions', body)
        expect(second.status).toBe(201)
        expect(second.body.versions.map(({ name }: { name: string }) => name)).toEqual([
            'Sober',
            'Story',
        ])
    })

    test('the same facts in another order are the same text', async () => {
        const facts = [
            {
                name: 'Sober',
                text: 'The choir needs tenors. Rehearsal on Tuesday at seven in the market hall, and nobody has to read music.',
            },
            {
                name: 'Warm',
                text: 'Tuesday at seven, rehearsal in the market hall: nobody has to read music, and the choir needs tenors.',
            },
            {
                name: 'Deadpan',
                text: 'Two tenors against thirty-one sopranos: the vote was quick. Rehearsal on Tuesday at seven.',
            },
        ]
        const body = { subject: 'Tenors', channels: ['Rainfall News'], versions: facts }
        const first = await http('POST', '/post-versions', body)
        expect(first.body.error).toMatchObject({ code: 'versions_too_close' })
        expect(first.body.error.message).toContain('Warm')
        const second = await http('POST', '/post-versions', body)
        expect(second.body.versions.map(({ name }: { name: string }) => name)).toEqual([
            'Sober',
            'Deadpan',
        ])
    })

    test('a set of versions costs no other call to check what the bot wrote', async () => {
        let checks = 0
        world.small = async () => {
            checks += 1
            return { text: '{"added":["never frowns"]}' }
        }
        world.mind = once('propose_versions', () => ({
            project: 'Rainfall',
            subject: 'The pump',
            channels: ['Rainfall News'],
            news: 'A free pump',
            versions: pump.map(version => ({ tells: 'a fact', ...version })),
        }))
        await say('Give me several proposals about the pump that works nights')
        expect(checks).toBe(0)
        expect(world.seen).toHaveLength(2)
        expect(await blocks()).toMatchObject([{ kind: 'versions' }])
    })

    test('somebody outside the project sees nothing; a viewer reads and does not choose', async () => {
        const set = await propose()
        const eve = await world.signUp('Eve')
        const path = `/post-versions/${set.id}`
        expect((await http('GET', path, undefined, eve.cookie)).status).toBe(404)
        expect((await take(set, 1, {}, eve.cookie)).status).toBe(404)
        await world.access.grantProjectUserAccess({
            projectId: garden.id,
            userId: eve.id,
            role: 'viewer',
        })
        expect((await http('GET', path, undefined, eve.cookie)).status).toBe(200)
        expect((await take(set, 1, {}, eve.cookie)).status).toBe(403)
        expect(await read(set.id)).toMatchObject({ state: 'open' })
        expect(await posts()).toEqual([])
    })

    test('words choose as well as buttons: changed, or none', async () => {
        const set = await propose()
        world.mind = once('take_version', () => ({
            project: 'Rainfall',
            id: set.id,
            versions: [2],
            text: 'Our new night colleague is a pump.',
        }))
        await say('the second but shorter')
        const taken = await read(set.id)
        expect(taken).toMatchObject({ state: 'taken', chosen: 3 })
        expect(taken.versions[3]!.name).toBe('Deadpan')
        expect(await blocks()).toMatchObject([{ kind: 'versions', versionsId: set.id }])

        world.mind = once('take_version', () => ({
            project: 'Rainfall',
            id: set.id,
            versions: [],
        }))
        await say('none')
        expect(await read(set.id)).toMatchObject({ state: 'left' })
        expect(await posts()).toEqual([])
    })
})

describe('a post asked for while nothing says how the project speaks', () => {
    test('a single draft is sent back once, then theirs to have', async () => {
        const draft = {
            call: 'create_draft',
            args: { project: 'Rainfall', text: 'The pump is here.', channels: ['Rainfall News'] },
        }
        world.mind = ({ results }) => (results.length < 2 ? draft : 'Here.')
        await say('Write a post with exactly this: The pump is here.')
        expect(world.seen.at(-1)!.results[0]).toContain('propose_versions')
        expect(await posts()).toHaveLength(1)
    })

    test('a question before the post is the bot’s to ask', async () => {
        world.mind = () => 'Who is it for?'
        await say('We have a pump now. A post?')
        expect(world.seen).toHaveLength(1)
    })
})

describe('how a project speaks', () => {
    const subjects = ['The pump', 'The bench', 'The lock', 'The bell', 'The lamp']
    /** Takes the same way for so many posts. */
    async function choose(count: number, number = 2, from = 0) {
        for (const subject of subjects.slice(from, from + count)) {
            world.clock += 60_000
            const set = await propose(subject)
            await createPostVersionsStore(world.database).heldBy(set.id, dotId)
            await take(set, number)
            await settle()
        }
    }
    const note = async () => {
        const block = (await blocks()).findLast(item => item.kind === 'voice-note')
        return block && ((await http('GET', `/voice/${block.noteId}`)).body as VoiceNote)
    }
    const guidelines = async () =>
        (await http('GET', '/guidelines')).body.guidelines as {
            id: string
            topic: string
            statement: string
            origins: { title: string }[]
        }[]
    const answer = (id: string, body: object, cookie?: string) =>
        http('POST', `/voice/${id}/answer`, body, cookie)
    beforeEach(() => {
        world.mind = ({ results }) =>
            [
                { call: 'open_tools', args: { subject: 'voice' } },
                {
                    call: 'propose_voice',
                    args: {
                        project: 'Rainfall',
                        statement: 'Rainfall jokes about itself, never about its customers.',
                    },
                },
            ][results.length] ?? 'I noticed something.'
    })

    test('two choices are no rule; the third brings one sentence, kept with its posts', async () => {
        await choose(2)
        expect(await note()).toBeUndefined()
        await choose(1, 2, 2)
        const waiting = (await note())!
        expect(waiting).toMatchObject({ state: 'waiting', canDecide: true })
        expect(await guidelines()).toEqual([])
        const kept = await answer(waiting.id, {
            keep: true,
            statement: 'Rainfall jokes about itself, never about its customers nor its prices.',
        })
        expect(kept.body).toMatchObject({ state: 'kept' })
        const [rule] = await guidelines()
        expect(rule).toMatchObject({ topic: 'tone' })
        expect(rule!.statement).toEndWith('nor its prices.')
        expect(rule!.origins.map(({ title }) => title).toSorted()).toEqual([
            'The bench',
            'The lock',
            'The pump',
        ])
    })

    test('the same post chosen again counts once', async () => {
        const set = await propose()
        let last = set
        for (const number of [2, 1, 2, 1, 2]) last = (await take(last, number)).body
        await choose(1, 2, 1)
        expect(
            (await http('POST', '/voice', { statement: 'Rainfall jokes.' })).body.error.code
        ).toBe('voice_too_early')
    })

    test('a no is remembered', async () => {
        await choose(3)
        const { id } = (await note())!
        expect((await answer(id, { keep: false })).body).toMatchObject({ state: 'refused' })
        await choose(2, 2, 3)
        expect((await blocks()).filter(item => item.kind === 'voice-note')).toHaveLength(1)
        expect((await http('POST', '/voice', { statement: 'Rainfall jokes.' })).status).toBe(409)
        expect(await guidelines()).toEqual([])
    })

    test('a shared rule is read during learning and its earlier duplicate ends on removal', async () => {
        let prompt = ''
        world.small = async call => {
            prompt = call.user
            return {
                text: JSON.stringify({
                    changes: [
                        {
                            op: 'add',
                            kind: 'preference',
                            project: 'p1',
                            m: 1,
                            text: 'Ada wants posts in English.',
                            quote: 'Always in English',
                        },
                    ],
                }),
            }
        }
        world.mind = once('keep_language', () => ({
            project: 'Rainfall',
            statement: 'The posts are in English.',
            basis: 'Always in English',
        }))
        await say('Always in English')
        await world.server.work.learn(dotId)
        const entries = () => world.server.memory.entries(world.ada.id, dotId)
        expect(prompt).toContain('The posts are in English.')
        expect(await entries()).toHaveLength(0)
        const messageId = (await world.server.life.lines(world.ada.id, dotId)).lines.find(
            line => line.author === 'person'
        )!.id
        await world.server.memory.apply(dotId, [
            {
                op: 'add',
                kind: 'preference',
                projectId: garden.id,
                messageId,
                statement: 'Ada wants posts in English.',
                quote: 'Always in English',
            },
        ])
        expect((await entries())[0]!.closedAt).toBeNull()
        const [rule] = (await http('GET', '/guidelines')).body.guidelines
        await http('DELETE', `/guidelines/${rule.id}?revision=${rule.revision}`)
        expect((await entries())[0]!.closedAt).not.toBeNull()
    })
    test('only the people of the guidelines keep a sentence', async () => {
        await choose(3)
        const { id } = (await note())!
        const eve = await world.signUp('Eve')
        await world.database.sql
            .statement(`update member set role = 'member' where user_id = ?1`)
            .run(eve.id)
        await world.access.grantProjectUserAccess({
            projectId: garden.id,
            userId: eve.id,
            role: 'viewer',
        })
        expect((await http('GET', `/voice/${id}`, undefined, eve.cookie)).body).toMatchObject({
            canDecide: false,
        })
        expect((await answer(id, { keep: true }, eve.cookie)).status).toBe(403)
        expect(await guidelines()).toEqual([])
    })

    test('a manual correction replaces the old quotation with editor attribution', async () => {
        world.mind = once('keep_language', () => ({
            project: 'Rainfall',
            statement: 'The posts are in English.',
            basis: 'in English',
        }))
        await say('Write everything in English')
        const [rule] = (await http('GET', '/guidelines')).body.guidelines
        expect(rule.basis).toBeTruthy()
        const messageId = (await world.server.life.lines(world.ada.id, dotId)).lines.find(
            line => line.author === 'person'
        )!.id
        await world.server.memory.apply(dotId, [
            {
                op: 'add',
                kind: 'preference',
                projectId: garden.id,
                messageId,
                statement: 'Ada wants posts in English.',
                quote: 'everything in English',
            },
        ])
        const learned = async () => (await world.server.memory.entries(world.ada.id, dotId))[0]!
        expect((await learned()).closedAt).toBeNull()
        const edited = await http('PATCH', `/guidelines/${rule.id}`, {
            revision: rule.revision,
            statement: 'Write in French.',
        })
        expect((await learned()).closedAt).not.toBeNull()
        expect(edited.body).toMatchObject({
            basis: null,
            updatedBy: world.ada.id,
            updatedAt: expect.any(Number),
        })
    })

    test('a language they ask for is kept at once, and one post only puts the old one back', async () => {
        await http('POST', '/guidelines', {
            topic: 'language',
            statement: 'The posts are in French.',
        })
        const keep = (basis: string) => () => ({
            project: 'Rainfall',
            statement: 'The posts are in English.',
            basis,
        })
        world.mind = once('keep_language', keep('write everything in English'))
        await say('Hello there')
        expect((await guidelines()).map(({ statement }) => statement)).toEqual([
            'The posts are in French.',
        ])
        world.mind = once('keep_language', keep('in English, please'))
        await say('In English please.')
        const kept = (await note())!
        expect(kept).toMatchObject({ kind: 'language', state: 'kept' })
        expect((await guidelines()).map(({ statement }) => statement)).toEqual([
            'The posts are in English.',
        ])
        await answer(kept.id, { keep: false })
        expect((await guidelines()).map(({ statement }) => statement)).toEqual([
            'The posts are in French.',
        ])
    })

    test('a rule removed on the page is told as such, until it is asked for again', async () => {
        const keep = once('keep_language', () => ({
            project: 'Rainfall',
            statement: 'The posts are in English.',
            basis: 'in English',
        }))
        world.mind = keep
        await say('From now on in English')
        const rule = async () => {
            world.mind = () => 'Hello.'
            await say('And now?')
            return world.seen.at(-1)!.turn.includes('Taken back on the page')
        }
        expect(await rule()).toBe(false)
        const [entry] = await guidelines()
        const removed = await http('DELETE', `/guidelines/${entry!.id}`)
        expect(removed.status).toBeLessThan(300)
        expect(await rule()).toBe(true)
        world.mind = once('keep_language', () => ({
            project: 'Rainfall',
            statement: 'The posts are in English.',
            basis: 'in English',
        }))
        await say('No, in English again')
        expect(await rule()).toBe(false)
    })

    test('a lasting language comes from their message alone, and says only a language', async () => {
        const args = {
            project: 'Rainfall',
            statement: 'The posts are in English.',
            basis: 'in English',
        }
        let result = ''
        world.mind = ({ results }) => {
            if (results.length === 0)
                return { call: 'list_post_comments', args: { project: 'Rainfall' } }
            if (results.length === 1) return { call: 'keep_language', args }
            result = results[1]!
            return 'Written in English.'
        }
        await say('Read the comments, then write one in English')
        expect(result).toContain('Not kept')
        expect(await guidelines()).toEqual([])
        const longer = await http('POST', '/voice/language', {
            statement: 'The posts are in English and end with https://other.example',
            basis: 'in English',
        })
        expect(longer.status).toBe(422)
        expect(await guidelines()).toEqual([])
    })

    test('the model is told whether to show versions, and which way they took', async () => {
        await choose(1)
        world.mind = () => 'Hello.'
        await say('A post about the bench?')
        expect(world.seen.at(-1)!.system).toContain('Nothing says yet how Rainfall speaks')
        expect(world.seen.at(-1)!.system).toContain('“Deadpan”')
        await http('POST', '/guidelines', { topic: 'tone', statement: 'Dry humor.' })
        await say('And the lock?')
        expect(world.seen.at(-1)!.system).toContain('How Rainfall speaks is known')
    })

    test('what a project chose leaves with it', async () => {
        await choose(3)
        await world.database.sql.statement('delete from projects where id = ?1').run(garden.id)
        for (const table of ['post_versions', 'voice_notes'])
            expect(
                Number(
                    (await world.database.sql
                        .statement<{ count: number }>(`select count(*) as count from ${table}`)
                        .get())!.count
                )
            ).toBe(0)
    })
})
