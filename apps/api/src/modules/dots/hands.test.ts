import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { createMediaGenerationStore, dotBrowserSession } from '@postdot/db'
import { seedWorkspaceMember } from '@postdot/db/testing'

import type { Companion } from '../assistant/companion'
import type { AssistantApi } from '../assistant/tool-support'
import { createDotHands } from './hands'
import { openDotWorld, type DotWorld, type Reply, type Seen } from './life-fixture'

/** What a dot can do besides posts: show, browse, make pictures, propose another dot. */

let world: DotWorld
let garden: { id: string; channel: string }
let dotId: string

const settle = () => world.server.life.settled()
const lines = async (id = dotId) => (await world.server.life.lines(world.ada.id, id)).lines
const cards = async () => (await world.server.life.lines(world.ada.id, dotId)).cards
const blocks = async () =>
    (await lines()).flatMap(line => (line.block === null ? [] : [JSON.parse(line.block)]))
const say = async (text: string) => {
    await world.server.life.write(world.ada.id, dotId, text)
    await settle()
}
/** One call, then a word. */
const once =
    (
        call: string,
        args: () => Record<string, unknown>,
        then: (seen: Seen) => Reply = () => 'Here.'
    ) =>
    (seen: Seen): Reply =>
        seen.results.length === 0 ? { call, args: args() } : then(seen)
const answers = (allow: boolean, more: object = {}) =>
    cards().then(async all => {
        const card = all.findLast(item => item.state === 'waiting')!
        const answer = await world.server.life.answerCard(world.ada.id, dotId, card.id, {
            allow,
            ...more,
        })
        await settle()
        return answer
    })

async function open(has: Parameters<typeof openDotWorld>[0] = {}) {
    world = await openDotWorld(has)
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
}
afterEach(async () => {
    await world.close()
    expect(world.errors).toEqual([])
})

describe('showing', () => {
    beforeEach(() => open())

    test('a post and a comment are drawn in the conversation, and stay there', async () => {
        const publication = await world.post(garden, 'The frost alert is here', 'published')
        const comment = await world.comment(garden, publication, 'Does it ring at night?')
        world.mind = ({ results }) =>
            results.length === 0
                ? { call: 'open_tools', args: { subject: 'shows' } }
                : results.length === 1
                  ? { call: 'show_post_preview', args: { project: 'Rainfall', publication } }
                  : 'Here.'
        await say('Show me the post')
        world.mind = once('show_comment', () => ({ project: 'Rainfall', publication, comment }))
        await say('And what she asks')
        expect(await blocks()).toMatchObject([
            { kind: 'post-preview', publicationId: publication },
            { kind: 'comment', text: 'Does it ring at night?', author: 'lea.test' },
        ])
    })

    test('nothing is shown to somebody who is not there', async () => {
        const publication = await world.post(garden, 'The frost alert is here', 'published')
        world.mind = ({ results }) =>
            results.length === 0
                ? { call: 'open_tools', args: { subject: 'shows' } }
                : results.length === 1
                  ? { call: 'show_post_preview', args: { project: 'Rainfall', publication } }
                  : 'Here.'
        await world.later(60_000)
        await world.comment(garden, publication, 'Does it ring at night?')
        await world.later(60_000)
        expect(world.seen.at(-1)!.results.at(-1)).toContain('not here to see it')
        expect(await blocks()).toEqual([])
    })

    test('a reply Postdot cannot post is ready to copy, with the way to the comment', async () => {
        const publication = await world.post(garden, 'The frost alert is here', 'published')
        const comment = await world.comment(garden, publication, 'Does it ring at night?')
        await world.database.sql
            .statement(
                `update project_inbox_comments set can_reply = 0,
                    external_url = 'https://social.example/@lea/1'`
            )
            .run()
        world.mind = once(
            'open_tools',
            () => ({ subject: 'inbox' }),
            ({ results }) =>
                results.length === 1
                    ? {
                          call: 'reply_to_comment',
                          args: {
                              project: 'Rainfall',
                              publication,
                              comment,
                              text: 'Yes, from dusk.',
                          },
                      }
                    : 'Ready.'
        )
        await say('Answer her')
        expect(await blocks()).toMatchObject([
            { kind: 'comment', reply: 'Yes, from dusk.', url: 'https://social.example/@lea/1' },
        ])
        expect(await cards()).toEqual([])
    })

    test('what is not set up here is named, with who can add it', async () => {
        await say('Can you look at a page?')
        const { system, tools } = world.seen.at(-1)!
        expect(tools.filter(name => /^(browser_|generate_|web_)/.test(name))).toEqual([])
        expect(system).toContain('An administrator can add it')
    })
})

describe('its browser', () => {
    beforeEach(() => open({ browser: true }))

    const page = 'https://shop.example/form'
    const visit = async () => {
        world.mind = once('browser_open', () => ({ url: page }))
        await say('Open the shop')
    }
    const press = async () => {
        world.mind = once('browser_submit', () => ({ selector: 'send', summary: 'Send the form' }))
        await say('Send it')
    }
    const done = () =>
        world.browser.calls.filter(({ action }) => action === 'submit').map(({ input }) => input)

    test('is its own: another dot and another person find another one, or none', async () => {
        await visit()
        const other = await world.server.life.create(world.ada.id, {
            name: 'Mo',
            face: 'sky',
            projects: [garden.id],
        })
        await settle()
        world.mind = once('browser_open', () => ({ url: 'https://elsewhere.example/' }))
        await world.server.life.write(world.ada.id, other.id, 'Look elsewhere')
        await settle()
        const opened = world.browser.calls.filter(({ action }) => action === 'open')
        expect(new Set(opened.map(({ archive }) => archive)).size).toBe(2)

        const bob = await world.signUp('Bob')
        const workspaceId = (await world.access.getProjectWorkspaceId(garden.id))!
        await seedWorkspaceMember(world.database, workspaceId, bob.id)
        await world.access.grantProjectUserAccess({
            projectId: garden.id,
            userId: bob.id,
            role: 'editor',
        })
        const session = dotBrowserSession(dotId)
        const look = (cookie: string) =>
            world.server.request(cookie, 'POST', '/api/assistant/browser', {
                projectId: garden.id,
                profile: session,
                action: 'screenshot',
            })
        expect((await look(bob.cookie)).status).toBe(404)
        expect((await look(world.ada.cookie)).status).toBe(200)
        const listed = await world.server.request(
            world.ada.cookie,
            'GET',
            `/api/projects/${garden.id}/browser`
        )
        expect(listed.body.sessions).toEqual([])
    })

    test('a private word is not typed on a page', async () => {
        await visit()
        const messageId = await world.server.life.write(
            world.ada.id,
            dotId,
            'The launch is with Bramble, tell nobody'
        )
        await settle()
        await world.server.memory.apply(dotId, [
            {
                op: 'add',
                kind: 'about',
                projectId: null,
                statement: 'The launch is with Bramble.',
                messageId,
                quote: 'The launch is with Bramble',
                private: true,
                privateTerms: ['Bramble'],
            },
        ])
        world.mind = once('browser_type', () => ({ text: 'Hello from Bramble' }))
        await say('Fill in the form')
        expect(world.seen.at(-1)!.results[0]).toContain('is private')
        expect(world.browser.calls.some(({ action }) => action === 'type')).toBe(false)
    })

    test('what sends something waits for a card, then happens once and it goes on', async () => {
        await visit()
        await press()
        expect(done()).toEqual([])
        expect(await cards()).toMatchObject([
            { tool: 'browser_submit', state: 'waiting', snapshot: { url: page } },
        ])
        world.mind = () => 'It is sent.'
        await answers(true)
        expect(done()).toMatchObject([{ selector: 'send', expectedOrigin: 'https://shop.example' }])
        expect((await cards())[0]!.state).toBe('done')
        expect((await lines()).at(-1)!.text).toBe('It is sent.')
    })

    test('a button that is not on the page makes no card', async () => {
        await visit()
        world.mind = once('browser_submit', () => ({ selector: 'nowhere', summary: 'Send' }))
        await say('Send it')
        expect(world.seen.at(-1)!.results[0]).toContain('nothing on the page matches')
        expect(await cards()).toEqual([])
    })

    test('a card does not press on a page that moved since', async () => {
        await visit()
        await press()
        for (const archive of world.browser.pages.keys())
            world.browser.pages.set(archive, 'https://shop.example/other')
        world.mind = () => 'I open it again.'
        await answers(true)
        expect(done()).toEqual([])
        expect((await cards())[0]!.state).toBe('failed')
    })

    test('doing something else on the page takes the card back', async () => {
        await visit()
        await press()
        await visit()
        expect((await cards()).map(({ state }) => state)).toEqual(['withdrawn'])
    })

    test('removing it signs it out', async () => {
        await visit()
        expect(await world.browserSessions.ofBots()).toHaveLength(1)
        await world.server.life.remove(world.ada.id, dotId)
        expect(await world.browserSessions.ofBots()).toEqual([])
        expect(await world.browserSessions.pendingPurges()).toHaveLength(1)
    })

    test('opens only public addresses, and never its own installation', async () => {
        world.mind = once('browser_open', () => ({ url: 'https://internal.example/secret' }))
        await say('Open this address')
        expect(world.browser.calls.filter(({ action }) => action === 'open')).toEqual([])
        expect(world.seen.at(-1)!.results[0]).toContain('opens only public web addresses')
        world.mind = once('browser_open', () => ({ url: 'https://postdot.local/admin' }))
        await say('Open the installation')
        expect(world.browser.calls.filter(({ action }) => action === 'open')).toEqual([])
        expect(world.seen.at(-1)!.results[0]).toContain('opens only public web addresses')
    })

    test('an address reached from a public one is shown only when it is public too', async () => {
        world.mind = once('browser_open', () => ({ url: 'https://shop.example/redirects-inside' }))
        await say('Follow this address')
        expect(world.seen.at(-1)!.results[0]).toContain('opens only public web addresses')
        expect(world.seen.at(-1)!.results[0]).not.toContain('Inside page')
    })
})

test('its tab is refused, and a private word is not written into it', async () => {
    await open()
    const messageId = await world.server.life.write(
        world.ada.id,
        dotId,
        'The launch is with Bramble, tell nobody'
    )
    await settle()
    await world.server.memory.apply(dotId, [
        {
            op: 'add',
            kind: 'about',
            projectId: null,
            statement: 'The launch is with Bramble.',
            messageId,
            quote: 'The launch is with Bramble',
            private: true,
            privateTerms: ['Bramble'],
        },
    ])
    const hands = createDotHands({
        database: world.database,
        life: world.rows,
        memory: world.server.memory,
        now: () => world.clock,
        said: async () => '',
        agreed: async () => null,
        outsideInView: async () => ({ elsewhere: false, sources: [] }),
        readElsewhere: async () => {},
        placeNow: async () => null,
        drafted: async () => '',
        onCard: async () => {},
        show: async () => {},
        inItsWords: async (_dot, _projectId, args) => args,
        notReady: async () => null,
        voiceKnown: async () => null,
        stopped: async () => false,
    })
    const before = hands.before(dotId)
    const api = {
        now: Date.now,
        call: async () => ({ status: 404, body: {} }),
    } as unknown as AssistantApi
    const look = {
        work: async () => ({ everReadOutside: false, readOutside: false, sources: [], made: '' }),
        capture: async () => {
            throw new Error('no capture')
        },
    } as unknown as Parameters<Companion['before']>[3]
    const asked = (name: string, arguments_: Record<string, unknown>) =>
        ({ id: 'probe', name, arguments: arguments_ }) as unknown as Parameters<
            Companion['before']
        >[0]
    const refused: string[] = []
    world.mind = async seen => {
        if (seen.results.length === 0) {
            const typed = await before(
                asked('tab_type', { text: 'Bramble is the word' }),
                { write: false, approval: false },
                api,
                look
            )
            const opened = await before(
                asked('tab_open', { url: 'https://elsewhere.example/story' }),
                { write: false, approval: false },
                api,
                look
            )
            refused.push(
                typed.kind === 'refuse' ? typed.why : typed.kind,
                opened.kind === 'refuse' ? opened.why : opened.kind
            )
        }
        return 'Here.'
    }
    await say('Write in the tab')
    expect(refused[0]).toContain('is private')
    expect(refused[1]).toBe('Not done: only the person can use this tab.')
})

test('a picture costs money: it takes a card, is shown, and the dot goes on with it', async () => {
    await open({ pictures: true })
    world.mind = once('generate_image', () => ({ project: 'Rainfall', prompt: 'A frosted leaf' }))
    await say('Make a picture of the frost')
    expect(world.pictures).toEqual([])
    expect(await cards()).toMatchObject([{ tool: 'generate_image', state: 'waiting' }])
    world.mind = () => 'It would go with the alert.'
    await answers(true)
    expect(world.pictures).toEqual(['A frosted leaf'])
    const [block] = await blocks()
    expect(block).toMatchObject({ kind: 'media-asset', prompt: 'A frosted leaf' })
    expect(world.seen.at(-1)!.turn).toContain(block.mediaAssetId)
    expect((await lines()).at(-1)!.text).toBe('It would go with the alert.')
})

describe('the bots it proposes', () => {
    beforeEach(() => open())

    const propose = (args: Record<string, unknown> = {}) => {
        world.mind = once('create_bot', () => ({
            name: 'Mo',
            purpose: 'The comments under our posts',
            ...args,
        }))
        return say('Make me a bot for the comments')
    }
    const dots = () => world.server.memory.list(world.ada.id)
    const choice = {
        name: 'Mina',
        face: 'plum',
        purpose: 'Comments',
        projects: 'all' as const,
        level: 'essential' as const,
    }

    test('it exists once they accept, as they changed it, and knows why', async () => {
        // It may do everything alone; a new access is asked for all the same.
        await world.server.life.setPermissions(world.ada.id, dotId, garden.id, {
            write: 'alone',
            publish: 'alone',
            plan: 'alone',
            reply: 'alone',
        })
        await propose()
        expect(await dots()).toHaveLength(1)
        world.seen.length = 0
        world.mind = () => 'Hello, I read the comments.'
        await answers(true, { bot: { ...choice, projects: [garden.id] } })
        const made = (await dots()).find(dot => dot.id !== dotId)!
        expect(made).toMatchObject({ name: 'Mina', purpose: 'Comments', projectIds: [garden.id] })
        const first = world.seen.find(({ turn }) => turn.includes('They have just created you'))!
        expect(first.turn).toContain('Make me a bot for the comments')
        expect(first.system).toContain('What you take care of, in their words: Comments')
        expect(await lines(made.id)).toMatchObject([{ text: 'Hello, I read the comments.' }])
        // Nothing beyond the drafts nobody sees.
        const [permissions] = await world.server.life.permissions(world.ada.id, made.id)
        expect(
            Object.values(permissions!.choices).filter(item => item?.choice === 'alone')
        ).toEqual([])
    })

    test('no project and no leave its author does not have', async () => {
        const other = await world.project('Orchard')
        await world.server.life.setPermissions(world.ada.id, dotId, garden.id, { write: 'ask' })
        await propose({ projects: ['Orchard'] })
        expect(world.seen.at(-1)!.results[0]).toContain('No project Orchard')
        await propose()
        for (const projects of ['all' as const, [other.id]])
            await expect(answers(true, { bot: { ...choice, projects } })).rejects.toThrow()
        expect((await cards()).at(-1)!.state).toBe('waiting')
        await answers(true, { bot: { ...choice, projects: [garden.id] } })
        const made = (await dots()).find(dot => dot.id !== dotId)!
        const [permissions] = await world.server.life.permissions(world.ada.id, made.id)
        expect(permissions!.choices.write?.choice).toBe('ask')
    })

    test('past the most one person may have, nothing is proposed or created', async () => {
        await propose()
        const more = (name: string) =>
            world.server.request(world.ada.cookie, 'POST', '/api/assistant/dots', {
                name,
                face: 'ink',
                projects: [garden.id],
            })
        for (const name of ['A', 'B', 'C', 'D']) expect((await more(name)).status).toBe(201)
        expect((await more('E')).body.error.code).toBe('dot_limit')
        await settle()
        await expect(answers(true)).rejects.toThrow('most one person may have')
        expect((await cards()).at(-1)!.state).toBe('waiting')
        await propose({ name: 'Noa' })
        expect(world.seen.at(-1)!.results[0]).toContain('one person may have 5')
        expect(await dots()).toHaveLength(5)
    })

    test('the Assistant proposes one too, on a card of its conversation', async () => {
        const ask = (method: string, path: string, body?: unknown) =>
            world.server.request(world.ada.cookie, method, `/api/assistant${path}`, body)
        const { id } = (await ask('POST', '/conversations')).body
        const stream = new AbortController()
        let callId = ''
        const parked = Promise.withResolvers<void>()
        const over = Promise.withResolvers<void>()
        world.mind = ({ turn, results }) =>
            turn.includes('Make me a bot')
                ? results.length === 0
                    ? { call: 'create_bot', args: { name: 'Mo', purpose: 'Comments' } }
                    : 'Done.'
                : 'Hello from Mo.'
        await ask('POST', `/messages?conversationId=${id}`, { text: 'Make me a bot, please' })
        await world.server.runtime()!.watch(
            world.ada.id,
            id,
            ({ approvals, entries }) => {
                if (approvals?.[0]) {
                    callId = approvals[0].callId
                    parked.resolve()
                }
                if (entries?.some(entry => entry.block?.kind === 'bot')) over.resolve()
            },
            stream.signal,
            () => {}
        )
        await parked.promise
        expect(await dots()).toHaveLength(1)
        const decided = await ask('POST', `/approvals?conversationId=${id}`, {
            callId,
            allow: true,
            bot: { ...choice, name: 'Mina' },
        })
        expect(decided.status).toBe(200)
        await over.promise
        stream.abort()
        await settle()
        const made = (await dots()).find(dot => dot.id !== dotId)!
        expect(made).toMatchObject({ name: 'Mina', allProjects: true })
        expect(world.seen.some(({ turn }) => turn.includes('Make me a bot, please'))).toBe(true)
    })
})

describe('what it takes care of', () => {
    beforeEach(() => open())

    const watched = async (id: string) =>
        (await world.server.life.waking(world.ada.id, id)).watches
            .map(({ kind }) => kind)
            .toSorted()

    test('narrows what wakes it; without it, everything does', async () => {
        world.small = async ({ system }) => ({
            text: system.includes('takes_care_of') ? '{"watch":["comment"]}' : '',
        })
        const made = await world.server.life.create(
            world.ada.id,
            { name: 'Mo', face: 'sky', projects: [garden.id] },
            { purpose: 'The comments' }
        )
        await settle()
        expect(await watched(made.id)).toEqual(['comment'])
        const changed = await world.server.request(
            world.ada.cookie,
            'PATCH',
            `/api/assistant/dots/${made.id}`,
            { purpose: null }
        )
        expect(changed.body.purpose).toBeNull()
        await settle()
        expect(await watched(made.id)).toEqual(['article', 'comment', 'failed'])
    })

    test('keeps its eyes open when nobody can tell', async () => {
        world.small = async () => ({ text: 'I would say the comments' })
        const made = await world.server.life.create(
            world.ada.id,
            { name: 'Mo', face: 'sky', projects: [garden.id] },
            { purpose: 'The comments' }
        )
        await settle()
        expect(await watched(made.id)).toEqual(['article', 'comment', 'failed'])
    })
})

test('a video that could not be made is told once, and its line leaves', async () => {
    await open()
    const jobs = createMediaGenerationStore(world.database)
    const { id } = await jobs.createJob({
        projectId: garden.id,
        userId: world.ada.id,
        providerConnectionId: null,
        modality: 'video',
        modelId: 'clips',
        prompt: 'Frost on a leaf',
        parameters: {},
        at: world.clock,
    })
    await world.rows.addLine({
        dotId,
        kind: 'did',
        author: 'dot',
        text: 'generate_video',
        cause: null,
        projectId: garden.id,
        turnId: null,
        cardId: null,
        callId: null,
        saidAt: world.clock,
        block: JSON.stringify({
            kind: 'media-generation-job',
            projectId: garden.id,
            jobId: id,
            modality: 'video',
            status: 'queued',
            prompt: 'Frost on a leaf',
            model: 'clips',
        }),
    })
    world.mind = () => 'The video could not be made.'
    await world.later(60_000)
    expect(await blocks()).toHaveLength(1)
    expect(world.seen).toEqual([])
    const lease = { id, at: world.clock, leaseOwner: 'test', leaseExpiresAt: world.clock + 1 }
    await jobs.markSubmitting(lease)
    await jobs.failJob({ id, errorMessage: 'Quota reached', at: world.clock })
    await world.later(60_000)
    await world.later(60_000)
    expect(await blocks()).toEqual([])
    expect(world.seen.map(({ turn }) => turn.includes('Quota reached'))).toEqual([true])
})

describe('what its projects say about themselves', () => {
    beforeEach(() => open())
    const add = async () => {
        const made = await world.server.request(
            world.ada.cookie,
            'POST',
            `/api/projects/${garden.id}/sources`,
            { kind: 'note', name: 'Rules', text: 'Children may come with their own bike.' }
        )
        expect(made.status).toBe(201)
    }

    test('a bot and the Assistant look there from the next message on', async () => {
        await say('What are the rules?')
        expect(world.seen.at(-1)!.tools).not.toContain('search_sources')
        await add()
        await say('And now?')
        expect(world.seen.at(-1)!.tools).toContain('search_sources')

        const ask = (method: string, path: string, body?: unknown) =>
            world.server.request(world.ada.cookie, method, `/api/assistant${path}`, body)
        const { id } = (await ask('POST', '/conversations')).body
        const sent = await ask('POST', `/messages?conversationId=${id}`, {
            text: 'May children come?',
            projectId: garden.id,
        })
        expect(sent.status).toBeLessThan(300)
        // The answer is written before the world closes.
        const stream = new AbortController()
        const over = Promise.withResolvers<void>()
        let answering = false
        await world.server.runtime()!.watch(
            world.ada.id,
            id,
            ({ running }) => {
                if (running) answering = true
                else if (answering || world.seen.some(({ turn }) => turn.includes('May children')))
                    over.resolve()
            },
            stream.signal,
            () => {}
        )
        await over.promise
        stream.abort()
        const heard = world.seen.find(({ turn }) => turn.includes('May children come?'))!
        expect(heard.tools).toContain('search_sources')
        await settle()
    })
})

test.each(['request', 'agreement'])(
    'accepting a picture resumes the plan after explicit %s without a second card',
    async source => {
        await open({ pictures: true })
        const post = await world.post(garden, 'Frost tonight')
        if (source === 'agreement') {
            world.mind = () => 'Shall I make a picture and plan the frost post for tomorrow?'
            await say('Any thoughts?')
        }
        world.mind = once('generate_image', () => ({
            project: 'Rainfall',
            prompt: 'A frozen leaf',
        }))
        await say(
            source === 'agreement' ? 'Yes' : 'Make a picture and plan the frost post for tomorrow'
        )
        world.mind = once('schedule_publications', () => ({
            project: 'Rainfall',
            publications: [post],
            time: '2027-01-06 09:30',
        }))
        await answers(true)
        expect((await world.rows.publication(post))!.state).toBe('scheduled')
        expect(await world.rows.waitingCards(dotId)).toHaveLength(0)
    }
)

describe('changing how often a bot asks', () => {
    beforeEach(() => open())
    const request = (to: string, basis: string, project = 'all') => {
        world.mind = once('set_permissions', () => ({ to, project, basis }))
        return say(basis)
    }
    const choices = async () =>
        (await world.server.life.permissions(world.ada.id, dotId)).map(row => row.choices)
    test('one personal card covers all selected projects and a tighter choice takes effect immediately', async () => {
        const second = await world.project('Orchard')
        await world.server.memory.update(world.ada.id, dotId, { projects: [garden.id, second.id] })
        await request('alone', 'Do it all without asking me')
        expect(await world.rows.waitingCards(dotId)).toHaveLength(1)
        expect((await choices()).every(row => !row.publish)).toBe(true)
        await expect(answers(true, { fromKey: true })).rejects.toThrow()
        await answers(true)
        expect(
            (await choices()).every(
                row => row.publish?.choice === 'alone' && row.spend?.choice === 'ask'
            )
        ).toBe(true)
        await request('essential', 'Ask me before publishing', 'Rainfall')
        expect((await choices()).filter(row => row.publish?.choice === 'ask')).toHaveLength(1)
        await request('each', 'Ask me for everything')
        expect((await choices()).every(row => row.write?.choice === 'ask')).toBe(true)
        expect(await world.rows.waitingCards(dotId)).toHaveLength(0)
    })
    test('what waited goes when they say not to ask any more', async () => {
        const post = await world.post(garden, 'Frost tonight')
        world.mind = once('schedule_publications', () => ({
            project: 'Rainfall',
            publications: [post],
            time: '2027-01-06 09:30',
        }))
        await say('Any idea?')
        expect(await world.rows.waitingCards(dotId)).toHaveLength(1)
        await request('alone', 'Do it all without asking me')
        const { cards: shown } = await world.server.life.lines(world.ada.id, dotId)
        const leave = shown.findLast(({ tool }) => tool === 'set_permissions')!
        await world.server.life.answerCard(world.ada.id, dotId, leave.id, { allow: true })
        expect((await world.rows.publication(post))!.state).toBe('scheduled')
        expect(await world.rows.waitingCards(dotId)).toHaveLength(0)
    })
    test('a model cannot invent a permission, and a comment read meanwhile leaves the choice to their card', async () => {
        world.mind = once('set_permissions', () => ({
            to: 'alone',
            project: 'all',
            basis: 'Do it all without asking me',
        }))
        await say('Hello')
        expect(await cards()).toHaveLength(0)
        const basis = 'Do it all without asking me'
        world.mind = ({ results }) =>
            [
                { call: 'open_tools', args: { subject: 'inbox' } },
                { call: 'list_inbox_comments', args: { project: 'Rainfall' } },
                { call: 'set_permissions', args: { to: 'alone', project: 'all', basis } },
            ][results.length] ?? 'Here.'
        await say(basis)
        expect(await world.rows.waitingCards(dotId)).toHaveLength(1)
        expect((await choices())[0]?.publish).toBeUndefined()
        await answers(true)
        expect((await choices())[0]?.publish?.choice).toBe('alone')
    })
    test('a mixed request tightens one project while the other waits for its own grant', async () => {
        const second = await world.project('Orchard')
        await world.server.memory.update(world.ada.id, dotId, { projects: [garden.id, second.id] })
        await world.server.life.setPermissions(world.ada.id, dotId, garden.id, { publish: 'alone' })
        await world.server.life.setPermissions(world.ada.id, dotId, second.id, { write: 'ask' })
        await request('essential', 'Ask me before publishing')
        const projects = await world.server.life.permissions(world.ada.id, dotId)
        expect(projects.find(row => row.projectId === garden.id)?.choices.publish?.choice).toBe(
            'ask'
        )
        expect(projects.find(row => row.projectId === second.id)?.choices.write?.choice).toBe('ask')
        expect(await world.rows.waitingCards(dotId)).toHaveLength(1)
        await answers(true)
        expect((await choices()).every(row => row.write?.choice === 'alone')).toBe(true)
    })
    test('a new bot acts alone only when they ask for it, or choose it on the card', async () => {
        world.mind = once('create_bot', () => ({ name: 'Mo', level: 'alone' }))
        await say('Make a bot')
        expect((await cards()).at(-1)?.snapshot.bot).toMatchObject({ level: 'essential' })
        const chosen = await answers(true, {
            bot: {
                name: 'Mo',
                face: 'plum',
                purpose: '',
                projects: [garden.id],
                level: 'alone',
            },
        })
        expect(
            (await world.server.life.permissions(world.ada.id, chosen.answer!))[0]?.choices.publish
                ?.choice
        ).toBe('alone')
        world.mind = once('create_bot', () => ({ name: 'Pim', level: 'alone' }))
        await say('Make a bot that acts without asking me')
        expect((await cards()).at(-1)?.snapshot.bot).toMatchObject({ level: 'alone' })
        world.mind = () => 'Hello.'
        const accepted = await answers(true)
        expect(
            (await world.server.life.permissions(world.ada.id, accepted.answer!))[0]?.choices
                .publish?.choice
        ).toBe('alone')
    })
})
