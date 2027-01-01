import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import type { PostVersions, ProjectMethod } from '@postdot/core'

import { openDotWorld, type DotWorld, type Reply, type Seen } from '../dots/life-fixture'
import en from './library/en.json' with { type: 'json' }
import fr from './library/fr.json' with { type: 'json' }

/** Ways of going about posts, kept or refused by people, and the two texts that show one (ADR-122). */

let world: DotWorld
let garden: { id: string; channel: string }
let dotId: string

const day = 86_400_000
const plainPost = 'The pump stands in front of the workshop since Monday.'
const methodPost = 'Your bike has a pump of its own now. It never sleeps.'
const facts = ['we put a free pump in front of the workshop']
const developers = en.developers

const settle = () => world.server.life.settled()
const http = (method: string, path: string, body?: unknown, cookie = world.ada.cookie) =>
    world.server.request(cookie, method, `/api/projects/${garden.id}${path}`, body)
const say = async (text: string) => {
    await world.server.life.write(world.ada.id, dotId, text)
    await settle()
}
const blocks = async () =>
    (await world.server.life.lines(world.ada.id, dotId)).lines.flatMap(line =>
        line.block === null ? [] : [JSON.parse(line.block) as Record<string, string>]
    )
/** What asks for a text of the trial, and not for a turn of the bot. */
const isTrial = (seen: Seen) => seen.system.startsWith('You write one post for')
const knowsMethod = (seen: Seen) => seen.system.includes(developers.lines[0]!)
/** A bot that makes these calls in order, and a model that writes both texts of a trial. */
const mind =
    (...calls: readonly (readonly [string, () => Record<string, unknown>])[]) =>
    (seen: Seen): Reply => {
        if (isTrial(seen)) return knowsMethod(seen) ? methodPost : plainPost
        const next = calls[seen.results.length]
        return next === undefined ? 'Here.' : { call: next[0], args: next[1]() }
    }
const tries = (more: object = {}) =>
    mind([
        'use_method',
        () => ({ project: garden.id, method: 'developers', subject: 'The pump', facts, ...more }),
    ])
const read = async (id: string): Promise<ProjectMethod> =>
    (await http('GET', `/methods/${id}?language=en`)).body
const versions = async (id: string): Promise<PostVersions> =>
    (await http('GET', `/post-versions/${id}`)).body
const list = async (language = 'en') =>
    (await http('GET', `/methods?language=${language}`)).body as {
        methods: ProjectMethod[]
        library: { key: string; name: string; lines: string[]; methodId: string | null }[]
    }
const answer = (id: string, keep: boolean, more: object = {}, cookie?: string) =>
    http('POST', `/methods/${id}/answer`, { keep, ...more }, cookie)
/** What the bot reads before it answers. */
const known = async () => {
    world.seen.length = 0
    world.mind = () => 'Hello.'
    await say('Good morning')
    return world.seen[0]!.system
}

const blueskyPost = (did: string, index: number, post: object = {}) => ({
    post: {
        uri: `at://${did}/app.bsky.feed.post/p${index}`,
        author: { did },
        likeCount: 10,
        record: {
            text: `Post number ${index} says one thing about the harvest of the week`,
            createdAt: new Date(world.clock - index * 3 * day).toISOString(),
        },
        ...post,
    },
})
function account(handle: string, posts: readonly unknown[], profile: object = {}) {
    const did = `did:plc:${handle.split('.')[0]}`
    const api = 'https://public.api.bsky.app/xrpc/app.bsky.'
    world.web.set(`${api}actor.getProfile?actor=${handle}`, [
        'application/json',
        JSON.stringify({ did, handle, displayName: handle.split('.')[0], ...profile }),
    ])
    world.web.set(
        `${api}feed.getAuthorFeed?actor=${encodeURIComponent(did)}&limit=100&filter=posts_no_replies`,
        ['application/json', JSON.stringify({ feed: posts })]
    )
}
const readingId = (seen: Seen, name: string) =>
    new RegExp(`# ${name}, reading (\\w+)`).exec(seen.results.join('\n'))![1]!
const lines = ['Open on the thing itself.', 'One thing for each post.', 'No countdown.']
const portrait = (reading: string, more: object = {}) => ({
    reading,
    does: 'They tell one thing a day about their field.',
    sounds: 'Like a neighbor over the fence.',
    never: 'They never sell.',
    moments: [{ post: 1, shows: 'One thing, told plainly.' }],
    ...more,
})

beforeEach(async () => {
    world = await openDotWorld()
    garden = await world.project('Rainfall')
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

describe('the same post without and with a method', () => {
    test('two requests that know nothing of each other write them from the same facts', async () => {
        await world.post(garden, 'The first frost is for Thursday.', 'published')
        world.mind = tries({ language: 'Spanish', length: 'two sentences' })
        await say('we put a free pump in front of the workshop, a post? be brutally honest')
        const requests = world.seen.filter(isTrial)
        expect(requests).toHaveLength(2)
        const [without, using] = requests as [Seen, Seen]

        // The first one does not know that a method exists.
        expect(knowsMethod(without)).toBe(false)
        expect(without.all).not.toContain(developers.name)
        expect(without.all.toLowerCase()).not.toContain('method')
        expect(knowsMethod(using)).toBe(true)
        // The second one does not see the first text, and nothing else differs.
        expect(using.all).not.toContain(plainPost)
        expect(using.turn).toBe(without.turn)
        const added = `The way the project goes about its posts. Follow it, except where the guidelines say otherwise.\n${developers.name}\n${developers.lines.map(line => `- ${line}`).join('\n')}\n\n`
        expect(using.system.replace(added, '')).toBe(without.system)
        for (const { system, all, tools } of requests) {
            expect(all).toContain(facts[0]!)
            expect(all).toContain('Spanish')
            expect(all).toContain('two sentences')
            expect(system).toContain('Plain words.')
            expect(system).toContain('The first frost is for Thursday.')
            // Nothing of the conversation comes with them.
            expect(all).not.toContain('brutally honest')
            expect(tools).toEqual([])
        }
        const [block] = await blocks()
        expect((await read(block!.methodId!)).trial).toMatchObject({
            without: plainPost,
            with: methodPost,
        })
    })

    test('an unanswered trial pauses suggestions for the project', async () => {
        world.mind = tries()
        await say('A post about the pump?')
        expect(await known()).not.toContain('- in_public')
        expect(
            (
                await http('POST', '/methods/try', {
                    method: 'developers',
                    subject: 'Another post',
                    facts,
                })
            ).status
        ).toBe(409)
    })

    test('facts that speak of the method are refused: the first text would know it', async () => {
        const wrong = await http('POST', '/methods/try', {
            method: 'developers',
            subject: 'The pump',
            facts: [`${facts[0]}. ${developers.lines[3]}`],
        })
        expect(wrong.status).toBe(422)
        expect(world.seen).toEqual([])
    })

    test('kept, the post goes on with the method and the bot opens it for the next ones', async () => {
        world.mind = tries()
        await say('A post about the pump?')
        const id = (await blocks())[0]!.methodId!
        expect((await list()).methods).toEqual([])
        const kept = (await answer(id, true)).body as ProjectMethod
        expect(kept.state).toBe('kept')
        const set = await versions(kept.trial!.versionsId!)
        expect(set).toMatchObject({ state: 'taken', chosen: 1, methodId: id })

        const system = await known()
        expect(system).toContain(id)
        // Its name and when it serves; its text only once it is opened.
        expect(system).not.toContain(developers.lines[0]!)
        const opened: string[] = []
        world.mind = seen => {
            opened.push(...seen.results)
            return seen.results.length === 0
                ? {
                      call: 'use_method',
                      args: {
                          project: garden.id,
                          method: id,
                          subject: 'The bench',
                          facts: ['a new bench'],
                      },
                  }
                : 'Ok.'
        }
        await say('And one about the bench?')
        expect(opened.join('\n')).toContain(developers.lines[0]!)
        expect(opened.join('\n')).toContain('do not mention the method')
    })

    test('refused, the first text goes on and the method is not proposed again', async () => {
        world.mind = tries()
        await say('A post about the pump?')
        const id = (await blocks())[0]!.methodId!
        expect(await known()).not.toContain('- in_public')
        const refused = (await answer(id, false)).body as ProjectMethod
        expect(await versions(refused.trial!.versionsId!)).toMatchObject({
            state: 'taken',
            chosen: 0,
        })
        const system = await known()
        expect(system).toContain('- in_public')
        expect(system).not.toContain('- developers')
        // Whatever the bot does, they are not asked twice.
        world.seen.length = 0
        world.mind = tries()
        await say('Another post, about the bench?')
        expect(world.seen.filter(isTrial)).toEqual([])
        expect(await blocks()).toHaveLength(1)
    })

    test('a method that changes nothing for this post is not a choice to make', async () => {
        world.mind = seen => (isTrial(seen) ? plainPost : 'Hello.')
        const made = await http('POST', '/methods/try', {
            method: 'developers',
            subject: 'The pump',
            facts,
        })
        expect(made.body.error).toMatchObject({ code: 'method_no_effect' })
        expect(made.body.error.message).toContain(plainPost)
        // Nobody answered, so it may still serve another post.
        expect(await known()).toContain('- developers')
    })

    test('a choice between the two says nothing of how the project speaks', async () => {
        for (const method of ['developers', 'in_public', 'plain_spoken']) {
            world.mind = tries()
            const made = await http('POST', '/methods/try', {
                method,
                subject: `The ${method}`,
                facts,
            })
            await answer(made.body.id, false)
        }
        world.seen.length = 0
        expect(await known()).not.toContain('Ways they took lately')
    })
})

describe('the methods of a project', () => {
    test('a trial version carries the language of the conversation', async () => {
        world.mind = tries()
        await world.server.life.write(world.ada.id, dotId, 'A post about the pump?', {
            language: 'fr',
        })
        await settle()
        const trial = (await read((await blocks())[0]!.methodId!)).trial!
        expect((await versions(trial.versionsId!)).versions[1]!.name).toBe(fr.developers.name)
    })

    test('ours are read in the language of the person, and added in one gesture', async () => {
        const { library } = await list('fr')
        expect(library.find(item => item.key === 'developers')!.name).toBe(fr.developers.name)
        const made = await http('POST', '/methods?language=fr', { key: 'developers' })
        expect(made.status).toBe(201)
        expect(made.body).toMatchObject({ state: 'kept', origin: 'postdot' })
        // Pressed twice, it is there once.
        expect((await http('POST', '/methods', { key: 'developers' })).body.id).toBe(made.body.id)
        expect((await list()).methods).toHaveLength(1)
    })

    test('a few at once: one more waits for a place', async () => {
        for (const key of ['developers', 'neighborhood_shop', 'new_version', 'in_public'])
            expect((await http('POST', '/methods', { key })).status).toBe(201)
        const more = await http('POST', '/methods', { name: 'Ours', lines })
        expect(more).toMatchObject({ status: 409, body: { error: { code: 'methods_full' } } })
        expect(await known()).not.toContain('does not know yet')
        const [first] = (await list()).methods
        expect((await http('DELETE', `/methods/${first!.id}`)).status).toBe(200)
        expect((await http('POST', '/methods', { name: 'Ours', lines })).status).toBe(201)
    })

    test('undo restores the same custom method', async () => {
        const { body } = await http('POST', '/methods', { name: 'Ours', lines })
        await http('DELETE', `/methods/${body.id}`)
        const restored = await http('POST', '/methods', { restore: body.id })
        expect(restored.body).toMatchObject({ id: body.id, state: 'kept', lines })
    })

    test('removed, nobody writes with it, and it is not proposed again', async () => {
        const { body } = await http('POST', '/methods', { key: 'developers' })
        await http('DELETE', `/methods/${body.id}`)
        expect(await read(body.id)).toMatchObject({ state: 'removed' })
        const system = await known()
        expect(system).not.toContain(body.id)
        expect(system).not.toContain('- developers')
        expect((await http('GET', `/methods/${body.id}/text`)).status).toBe(404)
        // They may still take it back themselves.
        expect((await http('POST', '/methods', { key: 'developers' })).body.state).toBe('kept')
    })

    test('two people: the one who read an older text does not write over the newer one', async () => {
        const { body } = await http('POST', '/methods', { name: 'Ours', lines })
        const bo = await world.signUp('Bo')
        await world.access.grantProjectUserAccess({
            projectId: garden.id,
            userId: bo.id,
            role: 'editor',
        })
        const change = (words: string[], cookie?: string) =>
            http(
                'PATCH',
                `/methods/${body.id}`,
                { name: 'Ours', lines: words, revision: body.revision },
                cookie
            )
        expect((await change([...lines, 'No emoji.'], bo.cookie)).status).toBe(200)
        expect((await change(lines)).status).toBe(409)
        expect((await read(body.id)).lines).toContain('No emoji.')
    })

    test('a viewer reads and decides nothing; somebody outside sees nothing', async () => {
        const waiting = (await http('POST', '/methods/propose', { name: 'Ours', lines })).body
        const eve = await world.signUp('Eve')
        // Whoever manages the workspace manages its projects; she is an ordinary member of it.
        await world.database.sql
            .statement(`update "member" set role = 'member' where user_id = ?1`)
            .run(eve.id)
        const attempts = () =>
            Promise.all([
                answer(waiting.id, true, {}, eve.cookie),
                http('POST', '/methods', { key: 'developers' }, eve.cookie),
                http('PATCH', `/methods/${waiting.id}`, { name: 'Mine', lines }, eve.cookie),
                http('DELETE', `/methods/${waiting.id}`, undefined, eve.cookie),
                http('POST', '/methods/readings', { ours: true }, eve.cookie),
                http('POST', '/methods/preview', { method: 'developers' }, eve.cookie),
            ])
        const get = async (path: string) => (await http('GET', path, undefined, eve.cookie)).status
        expect(await get('/methods')).toBe(404)
        expect((await attempts()).map(item => item.status)).toEqual(Array(6).fill(404))
        await world.access.grantProjectUserAccess({
            projectId: garden.id,
            userId: eve.id,
            role: 'viewer',
        })
        expect(await get(`/methods/${waiting.id}`)).toBe(200)
        expect((await attempts()).map(item => item.status)).toEqual(Array(6).fill(403))
        expect(await read(waiting.id)).toMatchObject({ state: 'waiting', name: 'Ours' })
    })

    test('a proposal nobody answers ends after fourteen days, with its readings, and stops blocking', async () => {
        const waiting = (await http('POST', '/methods/propose', { name: 'Ours', lines })).body
        await world.database.sql
            .statement(
                `insert into method_readings (id, project_id, method_id, name, network, url, figures, posts, read_at, place)
                 values ('reading-1', ?1, ?2, 'Pump', 'bluesky', 'https://example.test/pump', '{}', '[]', ?3, null)`
            )
            .run(garden.id, waiting.id, world.clock)
        const { createProjectMethodsStore } = await import('@postdot/db')
        const store = createProjectMethodsStore(world.database)
        world.clock += 13 * day
        expect(await read(waiting.id)).toMatchObject({ state: 'waiting' })
        expect(await store.reading(garden.id, 'reading-1')).not.toBeNull()
        world.clock += 2 * day
        expect(await read(waiting.id)).toMatchObject({ state: 'refused' })
        // No record waits any more, so offers and trials are no longer blocked.
        expect((await store.list(garden.id)).some(record => record.state === 'waiting')).toBe(false)
        expect(await store.reading(garden.id, 'reading-1')).toBeNull()
        // A fresh proposal is made freely afterwards.
        expect(
            (await http('POST', '/methods/propose', { name: 'Again', lines })).status
        ).toBeLessThan(300)
    })

    test('what the bot proposes is not used before a person keeps it, with their words', async () => {
        world.mind = mind(
            ['open_tools', () => ({ subject: 'methods' })],
            [
                'propose_method',
                () => ({
                    project: garden.id,
                    name: 'Our way',
                    serves: 'every post',
                    lines,
                    accounts: [],
                }),
            ]
        )
        await say('Make a method of how I just told you we write')
        const id = (await blocks())[0]!.methodId!
        expect(await known()).not.toContain('“Our way”')
        const text = { name: 'Our way', lines: [...lines, 'Never a slogan.'] }
        expect((await answer(id, true, { text })).body.lines).toContain('Never a slogan.')
        expect(await known()).toContain('“Our way”')
        // A second answer changes nothing.
        expect((await answer(id, false)).status).toBe(409)
    })

    test('the guidelines are said to win wherever a method is read', async () => {
        await http('POST', '/methods', { key: 'developers' })
        await http('POST', '/guidelines', { topic: 'tone', statement: 'Always end with a rhyme.' })
        const system = await known()
        expect(system).toContain('The guidelines win over a method.')
        expect(system).toContain('Always end with a rhyme.')
        world.seen.length = 0
        await http('POST', '/methods/try', { method: 'in_public', subject: 'The pump', facts })
        for (const { system } of world.seen.filter(isTrial)) {
            expect(system).toContain('Always end with a rhyme.')
            expect(system).toContain('subject to the requested language and length')
        }
    })

    test('its effect is shown on the latest post, and nothing is kept', async () => {
        expect(
            (await http('POST', '/methods/preview', { method: 'developers' })).body.error.code
        ).toBe('no_post')
        await world.post(garden, 'The first frost is for Thursday.', 'published')
        world.mind = tries()
        const shown = await http('POST', '/methods/preview', { method: 'developers' })
        expect(shown.body).toEqual({ without: plainPost, with: methodPost })
        expect(world.seen.map(seen => seen.turn)).toEqual([
            expect.stringContaining('first frost'),
            expect.stringContaining('first frost'),
        ])
        expect((await list()).methods).toEqual([])
    })
})

describe('a method drawn from accounts', () => {
    test('two accounts stay two parts, with figures the server counted', async () => {
        const video = { embed: { $type: 'app.bsky.embed.video#view' }, likeCount: 40 }
        account('orchard.test', [
            ...Array.from({ length: 24 }, (_, index) => blueskyPost('did:plc:orchard', index)),
            ...[24, 25, 26].map(index => blueskyPost('did:plc:orchard', index, video)),
            // Somebody else's words count for nobody.
            { ...blueskyPost('did:plc:other', 1), reason: { $type: 'repost' } },
        ])
        account('field.test', [blueskyPost('did:plc:field', 100)], {
            description: 'Now on https://mastodon.example/@field',
        })
        let told = ''
        world.mind = seen => {
            if (seen.results.length === 0)
                return {
                    call: 'open_tools',
                    args: { subject: 'methods' },
                }
            if (seen.results.length === 1)
                return {
                    call: 'read_accounts',
                    args: { project: garden.id, accounts: ['orchard.test', 'field.test'] },
                }
            told = seen.results.join('\n')
            return seen.results.length === 2
                ? {
                      call: 'propose_method',
                      args: {
                          project: garden.id,
                          name: 'The thing first',
                          serves: 'every post',
                          lines,
                          accounts: [
                              portrait(readingId(seen, 'orchard')),
                              portrait(readingId(seen, 'field'), { unsure: 'What works.' }),
                          ],
                      },
                  }
                : 'Here they are.'
        }
        await say('Look at orchard.test and field.test and make a method')
        // What is little or silent is said, and does not stop the work.
        expect(told).toContain('FEW POSTS')
        expect(told).toContain('SILENT HERE')
        expect(told).toContain('https://mastodon.example/@field')

        const method = await read((await blocks())[0]!.methodId!)
        expect(method).toMatchObject({ origin: 'accounts', state: 'waiting' })
        const [orchard, field] = method.portraits
        expect(orchard!.figures).toMatchObject({ posts: 27, silentSince: null, measure: 'likes' })
        expect(orchard!.figures.kinds).toEqual([
            { kind: 'video', posts: 3, average: 40 },
            { kind: 'text', posts: 24, average: 10 },
        ])
        expect(orchard!.moments[0]!.url).toBe('https://bsky.app/profile/orchard.test/post/p0')
        expect(field!.figures).toMatchObject({ posts: 1, perWeek: null })
        expect(field!.figures.silentSince).not.toBeNull()
        expect(field!.figures.kinds[0]!.average).toBeNull()
        expect(field!.unsure).toBe('What works.')
    })

    test('their way of doing is taken, never their sentences', async () => {
        account('orchard.test', [blueskyPost('did:plc:orchard', 1)])
        const theirs = 'Post number 1 says one thing about the harvest of the week'
        const { text } = (await http('POST', '/methods/readings', { accounts: ['orchard.test'] }))
            .body
        const reading = /reading (\w+)/.exec(text)![1]!
        const propose = (words: string[]) =>
            http('POST', '/methods/propose', {
                name: 'The thing first',
                lines: words,
                accounts: [portrait(reading)],
            })
        expect((await propose([...lines, `Write: ${theirs}`])).status).toBe(422)
        const { body } = await propose(lines)
        await answer(body.id, true)

        const drafts = async () =>
            (await http('GET', '/publications?limit=100')).body.publications.length as number
        const draft = (words: string) =>
            mind([
                'create_draft',
                () => ({ project: garden.id, channels: ['Rainfall News'], text: words }),
            ])
        world.mind = draft(`Here it is. ${theirs}.`)
        await say('A post about the harvest?')
        expect(await drafts()).toBe(0)
        expect(world.seen.at(-1)!.results.join('')).toContain('word for word')
        world.mind = draft('We picked the first pears this morning.')
        await say('A post about the pears?')
        expect(await drafts()).toBe(1)
        // Somebody who wants to quote them says so with the words.
        world.mind = draft(`As they say: ${theirs}`)
        await say(`Quote them: “${theirs}”`)
        expect(await drafts()).toBe(2)
    })

    test('a place nobody can read in public is said, with another way to go on', async () => {
        const { text } = (
            await http('POST', '/methods/readings', {
                accounts: ['https://x.com/orchard'],
                pasted: { name: 'Orchard', posts: ['Three pears. One left for the birds.'] },
            })
        ).body
        expect(text).toContain('Postdot cannot read X in public')
        expect(text).toContain('paste')
        expect(text).toMatch(/# Orchard, reading \w+, on pasted/)
    })

    test('made to measure: what worked is counted channel by channel', async () => {
        for (const text of ['Frost on Thursday.', 'The pump is back.', 'Free soup at noon.'])
            await world.post(garden, text, 'published')
        const { text } = (await http('POST', '/methods/readings', { ours: true })).body
        expect(text).toContain('# Rainfall News')
        expect(text).toContain('The pump is back.')
        const { body } = await http('POST', '/methods/propose', {
            name: 'What worked',
            lines,
            accounts: [portrait(/reading (\w+)/.exec(text)![1]!)],
        })
        expect(body).toMatchObject({ origin: 'project', portraits: [{ network: 'project' }] })
        // Their own sentences are theirs to use again.
        await answer(body.id, true)
        world.mind = mind([
            'create_draft',
            () => ({
                project: garden.id,
                channels: ['Rainfall News'],
                text: 'Frost on Thursday.',
            }),
        ])
        await say('Say again that there is frost')
        expect((await http('GET', '/publications?limit=100')).body.publications).toHaveLength(4)
    })
})
