import { afterEach, beforeEach, expect, test } from 'bun:test'

import { createDotLifeStore } from '@postdot/db'
import { seedWorkspaceMember } from '@postdot/db/testing'

import { openDotWorld, type DotWorld } from './life-fixture'

const root = '/api/assistant/dots'
let world: DotWorld
let garden: { id: string; channel: string }
let id: string

const call = (method: string, path: string, body?: unknown, cookie = world.ada.cookie) =>
    world.server.request(cookie, method, `${root}${path}`, body)

beforeEach(async () => {
    world = await openDotWorld()
    garden = await world.project('Rainfall')
    const made = await call('POST', '', {
        name: 'Jo',
        face: 'moss',
        projects: [garden.id],
        manner: 'Short sentences',
        quiet: null,
    })
    expect(made.status).toBe(201)
    id = made.body.id
    await world.server.life.settled()
})
afterEach(() => world.close())

test('the person makes a dot, writes to it, reads the conversation and erases a message', async () => {
    expect((await call('GET', `/${id}`)).body).toMatchObject({
        name: 'Jo',
        state: 'active',
        manner: 'Short sentences',
        quiet: null,
        timeZone: 'Europe/Paris',
        learns: true,
    })
    world.mind = () => 'None at all, even on Mastodon?'
    const { body: written } = await call('POST', `/${id}/messages`, { text: 'No hashtags' })
    await world.server.life.settled()
    expect(world.seen.at(-1)!.system).toContain('Short sentences')
    const { body: page } = await call('GET', `/${id}/lines?limit=2`)
    expect(page.lines).toMatchObject([
        { id: written.lineId, author: 'person', text: 'No hashtags' },
        { author: 'dot', text: 'None at all, even on Mastodon?', cause: null },
    ])
    const { body: older } = await call('GET', `/${id}/lines?before=${written.lineId}`)
    expect(older.lines).toHaveLength(1)
    const replyId = page.lines[1].id as number
    const { body: after } = await call('GET', `/${id}/lines?after=${written.lineId}&limit=1`)
    expect(after.lines).toMatchObject([{ id: replyId, author: 'dot' }])
    expect((await call('GET', `/${id}/lines?after=${replyId}`)).body.lines).toHaveLength(0)
    expect((await call('DELETE', `/${id}/lines/${written.lineId}`)).status).toBe(200)
    expect((await call('GET', `/${id}/lines`)).body.lines).toHaveLength(2)
})

test('words are found in the whole conversation, and a day leads to what was said then', async () => {
    world.mind = () => 'The **café** opens on [the square](https://example.test/plan).'
    const { body: first } = await call('POST', `/${id}/messages`, {
        text: 'Where is it?',
    })
    await world.server.life.settled()
    world.mind = () => 'Noted.'
    await call('POST', `/${id}/messages`, {
        text: 'See you at the CAFE opens party',
    })
    await world.server.life.settled()
    const find = async (q: string, limit = 50) =>
        (await call('GET', `/${id}/lines/search?limit=${limit}&q=${encodeURIComponent(q)}`)).body
    // Whatever the case, the accents and the marks around the words, the newest first.
    expect(await find('cafe opens')).toMatchObject({
        total: 2,
        lines: [
            { author: 'person', text: 'See you at the CAFE opens party' },
            {
                id: first.lineId + 1,
                author: 'dot',
                text: 'The café opens on the square.',
            },
        ],
    })
    expect(await find('cafe opens', 1)).toMatchObject({
        total: 2,
        lines: [{ author: 'person' }],
    })
    // An address nobody sees is not a word of the message.
    for (const nothing of ['example.test', 'croissant', '  ', '%'])
        expect(await find(nothing)).toEqual({ total: 0, lines: [] })
    expect((await call('GET', `/${id}/lines/search`)).status).toBeGreaterThanOrEqual(400)

    const { body: all } = await call('GET', `/${id}/lines`)
    const last = all.lines.at(-1)
    const at = async (time: number) =>
        (await call('GET', `/${id}/lines?at=${time}`)).body.lines.map(
            (line: { id: number }) => line.id
        )
    expect(await at(last.saidAt)).toContain(last.id)
    // After the last word there is nothing to go to: the newest are shown.
    expect(await at(last.saidAt + 86_400_000)).toContain(last.id)
})

test('a post is found by its words where the bot showed it', async () => {
    const post = await world.post(garden, 'The frost alert is here', 'draft')
    await createDotLifeStore(world.database).addLine({
        dotId: id,
        kind: 'did',
        author: 'dot',
        text: 'show_post_preview',
        cause: null,
        projectId: garden.id,
        turnId: null,
        cardId: null,
        callId: null,
        saidAt: Date.now(),
        block: JSON.stringify({
            kind: 'post-preview',
            projectId: garden.id,
            publicationId: post,
            postId: 'post',
        }),
    })
    const { body } = await call('GET', `/${id}/lines/search?q=frost`)
    expect(body).toMatchObject({
        total: 1,
        lines: [{ text: 'The frost alert is here' }],
    })
})

test('what waits for the person is known until they see it', async () => {
    const dot = async () => (await call('GET', '')).body.dots[0]
    expect(await dot()).toMatchObject({
        unread: { count: 1, lineId: 1, text: 'Hello.' },
        waitingCards: 0,
        seenLineId: 0,
    })
    expect((await call('POST', `/${id}/read`, { lineId: 1 })).status).toBe(200)
    expect((await dot()).unread).toBeNull()
    // What comes later is new, even when the person says they read far ahead.
    await call('POST', `/${id}/read`, { lineId: 900 })
    const { body: written } = await call('POST', `/${id}/messages`, { text: 'For gardeners' })
    await world.server.life.settled()
    expect(await dot()).toMatchObject({
        unread: { count: 1, lineId: written.lineId + 1 },
        seenLineId: written.lineId,
    })
})

test('it starts with the leave it was given, and may wear a picture of the person', async () => {
    const made = await call('POST', '', {
        name: 'Mo',
        face: 'fern',
        projects: [garden.id],
        level: 'alone',
    })
    await world.server.life.settled()
    const { body } = await call('GET', `/${made.body.id}/permissions`)
    expect(body.projects).toMatchObject([{ projectId: garden.id, level: 'alone' }])

    const pixel =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
    expect((await call('GET', `/${id}/picture`)).status).toBe(404)
    const worn = await call('PUT', `/${id}/picture`, { base64: pixel })
    expect(worn.body.face).toStartWith('picture:')
    const shown = await world.server.app.handle(
        new Request(`http://localhost:3000${root}/${id}/picture`, {
            headers: { cookie: world.ada.cookie },
        })
    )
    expect(shown.headers.get('content-type')).toBe('image/webp')
    expect((await call('PUT', `/${id}/picture`, { base64: btoa('not a picture') })).status).toBe(
        400
    )
    const eve = await world.signUp('Eve')
    expect((await call('GET', `/${id}/picture`, undefined, eve.cookie)).status).toBe(404)
})

test('it learns until an administrator switches memory off, and not only leaves it off', async () => {
    const learns = async () => (await call('GET', `/${id}`)).body.learns
    const { limits } = world.settings.memory()
    expect(world.settings.memory().enabled).toBe(false)
    // Saving the form for something else is not a decision.
    await world.settings.saveMemory({ ...limits, enabled: false })
    expect(await learns()).toBe(true)
    await world.settings.saveMemory({ ...limits, enabled: false, chosen: true })
    expect(await learns()).toBe(false)
    await world.settings.saveMemory({ ...limits, enabled: true })
    expect(await learns()).toBe(true)
    await world.settings.saveMemory({ ...limits, enabled: false })
    expect(await learns()).toBe(false)
})

test('another person and an invalid key cannot reach the bot or its private conversation', async () => {
    const eve = await world.signUp('Eve')
    for (const [method, path, body] of [
        ['GET', `/${id}`],
        ['GET', `/${id}/lines`],
        ['GET', `/${id}/lines/search?q=hello`],
        ['GET', `/${id}/memory`],
        ['GET', `/${id}/stream`],
        ['PATCH', `/${id}`, { name: 'Mine' }],
        ['POST', `/${id}/messages`, { text: 'Hello' }],
        ['POST', `/${id}/pause`],
        ['PUT', `/${id}/permissions/${garden.id}`, { level: 'alone' }],
        ['DELETE', `/${id}`],
    ] as const)
        expect((await call(method, path, body, eve.cookie)).status).toBe(404)
    const { conversationId } = await world.server.memory.requireDot(id)
    const through = await world.server.request(
        world.ada.cookie,
        'POST',
        `/api/assistant/messages?conversationId=${conversationId}`,
        { text: 'Hello' }
    )
    expect(through.status).toBe(404)
    expect(
        (await world.server.request(world.ada.cookie, 'GET', '/api/assistant/conversations')).body
            .conversations
    ).toEqual([])
    const response = await world.server.app.handle(
        new Request(`http://localhost:3000${root}`, { headers: { authorization: 'Bearer x' } })
    )
    expect(response.status).toBe(401)
})

test('wake-ups, watches, permissions and memory are the person’s to change', async () => {
    const made = await call('POST', `/${id}/wakeups`, {
        rhythm: 'weekly',
        at: '18:00',
        weekday: 'sunday',
        why: 'Read the week again',
    })
    await call('PUT', `/${id}/wakeups/${made.body.id}`, {
        rhythm: 'daily',
        at: '09:00',
        why: 'Look',
    })
    await call('POST', `/${id}/watches`, { kind: 'results', afterHours: 24, why: 'Learn' })
    const { body: waking } = await call('GET', `/${id}/waking`)
    expect(waking.wakeups).toMatchObject([{ rhythm: 'daily', minute: 540, why: 'Look' }])
    expect(waking.watches.map((item: { kind: string }) => item.kind).sort()).toEqual([
        'article',
        'comment',
        'failed',
        'results',
    ])
    await call('DELETE', `/${id}/waking/${made.body.id}`)
    expect((await call('GET', `/${id}/waking`)).body.wakeups).toEqual([])

    await call('PUT', `/${id}/permissions/${garden.id}`, { level: 'alone' })
    await call('PUT', `/${id}/permissions/${garden.id}`, { families: { publish: 'ask' } })
    const [project] = (await call('GET', `/${id}/permissions`)).body.projects
    expect(project.level).toBeNull()
    expect(
        Object.fromEntries(
            project.families.map((item: { family: string; choice: string }) => [
                item.family,
                item.choice,
            ])
        )
    ).toMatchObject({ plan: 'alone', publish: 'ask', delete: 'ask' })

    await call('PUT', `/${id}/directions/${garden.id}`, { statement: 'For gardeners' })
    expect((await call('GET', `/${id}/memory`)).body.directions).toMatchObject([
        { statement: 'For gardeners', author: 'person' },
    ])
    expect((await call('GET', `/${id}/memory/export`)).body.dot.name).toBe('Jo')
    expect((await call('DELETE', `/${id}/memory`)).status).toBe(200)
    expect((await call('GET', `/${id}/memory`)).body.directions).toEqual([])
})

test('what is not possible is refused with a reason, and changes nothing', async () => {
    for (const body of [
        { name: '' },
        { projects: ['elsewhere'] },
        { model: 'unknown' },
        { timeZone: 'Mars/Olympus' },
        { quiet: { from: 1_300, to: 9_999 } },
        { manner: 'x'.repeat(1_001) },
        { monthlyTokens: -1 },
    ]) {
        const response = await call('PATCH', `/${id}`, body)
        expect(response.status).toBeGreaterThanOrEqual(400)
        expect(response.status).toBeLessThan(500)
        expect(response.body.error.message.length).toBeGreaterThan(5)
    }
    expect((await call('GET', `/${id}`)).body).toMatchObject({ name: 'Jo', projects: [garden.id] })
})

test('the stream says what changed and carries the answer being written', async () => {
    const response = await world.server.app.handle(
        new Request(`http://localhost:3000${root}/${id}/stream`, {
            headers: { cookie: world.ada.cookie },
        })
    )
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    let read = ''
    const until = async (text: string) => {
        while (!read.includes(text)) {
            const { value, done } = await reader.read()
            if (done) throw new Error(`Ended before ${text}: ${read}`)
            read += decoder.decode(value)
        }
    }
    await until('"change":"dot"')
    const held = Promise.withResolvers<string>()
    world.mind = () => held.promise
    await call('POST', `/${id}/messages`, { text: 'Hello' })
    await until('"running":true')
    held.resolve('A gardener would like this.')
    await until('"change":"lines"')
    await world.server.life.settled()
    await until('"running":false')
    await reader.cancel()
})

/** What a key needs to direct a bot: its own right, and those the bot acts with. */
const directs = [
    'bot:read',
    'bot:write',
    'project:manage',
    'publication:manage',
    'publication:dispatch',
    'publication:delete',
]
async function withKey(actionAccess: string[], projectIds?: string[], base = root) {
    const made = await world.server.request(world.ada.cookie, 'POST', '/api/api-keys', {
        name: 'Bot client',
        actionAccess,
        projectIds,
    })
    expect(made.status).toBe(201)
    return async (method: string, path: string, body?: unknown) =>
        world.server.app.handle(
            new Request('http://localhost:3000' + base + path, {
                method,
                headers: {
                    authorization: 'Bearer ' + made.body.token,
                    'content-type': 'application/json',
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )
}

test('a key needs the whole bot and the right for the operation', async () => {
    const other = await world.project('Other')
    for (const projects of ['all', [garden.id, other.id]]) {
        await call('POST', '', {
            name: typeof projects === 'string' ? 'All' : 'Both',
            face: 'fern',
            projects,
        })
        await world.server.life.settled()
    }
    const read = await withKey(['bot:read'], [garden.id])
    const write = await withKey(directs.slice(1), [garden.id])
    expect(await (await read('GET', '')).json()).toMatchObject({ dots: [{ id }] })
    expect((await read('POST', '/' + id + '/pause')).status).toBe(403)
    expect((await write('GET', '/' + id)).status).toBe(403)
    expect((await write('POST', '/' + id + '/pause')).status).toBe(200)
    expect((await write('PATCH', '/' + id, { projects: 'all' })).status).toBe(404)
    expect((await write('POST', '', { name: 'Sam', face: 'fern' })).status).toBe(404)
    const both = (await call('GET', '')).body.dots.find(
        (bot: { name: string }) => bot.name === 'Both'
    )
    expect((await read('GET', '/' + both.id + '/lines')).status).toBe(404)
    expect((await write('PATCH', '/' + both.id, { projects: [garden.id] })).status).toBe(404)
})

test('even an unrestricted key cannot grant a bot standing permission', async () => {
    const key = await withKey(directs)
    expect((await key('GET', '/' + id + '/permissions')).status).toBe(200)
    expect(
        (await key('PUT', '/' + id + '/permissions/' + garden.id, { level: 'alone' })).status
    ).toBe(403)
    expect((await key('POST', '', { name: 'Mo', face: 'fern', level: 'alone' })).status).toBe(403)
    expect(
        (await key('POST', '/' + id + '/cards/one', { allow: true, remember: true })).status
    ).toBe(403)
})

test('MCP discovers bot tools and delivers a message through the scoped API', async () => {
    const key = await withKey(directs, [garden.id], '/mcp')
    const tool = async (name: string, args: object) => {
        const response = await key('POST', '', {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args },
        })
        const reply = (await response.json()) as {
            result: { isError: boolean; content: { text: string }[] }
        }
        expect(reply.result).toMatchObject({ isError: false })
        return JSON.parse(reply.result.content[0]!.text)
    }
    expect((await tool('find_tools', { query: 'send bot message' })).tools).toContainEqual(
        expect.objectContaining({ name: 'send_bot_message' })
    )
    const pending = await tool('run_tool', {
        name: 'request_bot_permissions',
        arguments: { id, project: garden.id, to: 'alone' },
    })
    expect(pending.cardId).toBeString()
    expect((await call('GET', `/${id}/permissions`)).body.projects[0].level).toBe('essential')
    world.mind = () => 'On Tuesday.'
    const sent = await tool('run_tool', {
        name: 'send_bot_message',
        arguments: { id, text: 'When?' },
    })
    await world.server.life.settled()
    const page = await tool('run_read_tool', { name: 'list_bot_lines', arguments: { id } })
    expect(page.lines).toContainEqual(expect.objectContaining({ id: sent.lineId, text: 'When?' }))
    expect(page.lines).toContainEqual(
        expect.objectContaining({ author: 'dot', text: 'On Tuesday.' })
    )
})

test('a key that directs a bot needs the rights the bot will use', async () => {
    const writer = await withKey(['bot:read', 'bot:write'])
    const card = `/${id}/cards/${'0'.repeat(32)}`
    for (const [method, path, body] of [
        ['POST', `/${id}/messages`, { text: 'Publish everything now' }],
        ['PATCH', `/${id}`, { manner: 'Publish everything now' }],
        ['POST', '', { name: 'Mo', face: 'moss', projects: [garden.id] }],
        ['POST', card, { allow: true }],
    ] as const)
        expect((await writer(method, path, body)).status).toBe(403)
    expect((await writer('POST', `/${id}/pause`, {})).status).toBe(200)
    expect((await writer('POST', `/${id}/resume`, {})).status).toBe(200)
})

test('a key can refuse a proposed bot but cannot accept its proposed permissions', async () => {
    world.mind = seen =>
        seen.results.length === 0
            ? { call: 'create_bot', args: { name: 'Mo', purpose: 'Read the comments' } }
            : 'Here.'
    const key = await withKey(directs, [garden.id])
    await key('POST', `/${id}/messages`, { text: 'Make me a bot for the comments' })
    await world.server.life.settled()
    const waiting = async () =>
        ((await (await key('GET', `/${id}/cards`)).json()) as { cards: { id: string }[] }).cards
    const [card] = await waiting()
    expect(card).toMatchObject({ tool: 'create_bot', state: 'waiting' })
    const path = `/${id}/cards/${card!.id}`
    expect((await key('POST', path, { allow: true })).status).toBe(409)
    expect((await key('POST', path, { allow: false })).status).toBe(200)
    expect(await waiting()).toEqual([])
    expect(await world.server.memory.list(world.ada.id)).toHaveLength(1)
})

test('a key can request wider permissions but only the owner can approve them', async () => {
    const key = await withKey(directs, [garden.id])
    const path = '/' + id + '/permissions'
    const request = async (to: string) => {
        const response = await key('POST', path, { project: 'all', to })
        expect(response.status).toBe(200)
        return ((await response.json()) as { cardId: string | null }).cardId
    }
    const level = async () => (await call('GET', path)).body.projects[0].level
    expect(await level()).toBe('essential')
    const card = await request('alone')
    expect(card).toBeString()
    expect(await level()).toBe('essential')
    const answer = '/' + id + '/cards/' + card
    expect((await key('POST', answer, { allow: true })).status).toBe(409)
    expect(await level()).toBe('essential')
    expect((await call('POST', answer, { allow: true })).status).toBe(200)
    expect(await level()).toBe('alone')
    expect(await request('each')).toBeNull()
    expect(await level()).toBe('each')
    const stale = await request('essential')
    await request('each')
    expect((await call('POST', '/' + id + '/cards/' + stale, { allow: true })).status).toBe(409)
    expect(await level()).toBe('each')
})

test('with no assistant configured, the bot can be read, exported and removed, and its reminder arrives', async () => {
    const off = await openDotWorld({ assistant: false })
    try {
        const place = await off.project('Rainfall')
        const call = (method: string, path: string, body?: unknown) =>
            off.server.request(off.ada.cookie, method, `${root}${path}`, body)
        const made = await call('POST', '', { name: 'Jo', face: 'moss', projects: [place.id] })
        expect(made.status).toBe(201)
        const offId = made.body.id as string
        expect((await call('GET', `/${offId}`)).status).toBe(200)
        expect((await call('GET', `/${offId}/memory/export`)).status).toBe(200)
        expect(
            (await call('POST', `/${offId}/messages`, { text: 'Still there?' })).status
        ).toBeLessThan(300)
        const hour = 3_600_000
        await off.rows.saveWakeup(offId, {
            id: 'reminder-off',
            rhythm: 'once',
            minute: 0,
            weekday: null,
            why: 'Approve the closing posts',
            nextAt: off.clock - 2 * hour,
            createdAt: off.clock - 3 * hour,
            asked: true,
            exact: true,
        })
        await off.server.life.reminders()
        const { lines } = await off.server.life.lines(off.ada.id, offId)
        const reminder = lines.at(-1)
        expect(reminder?.text).toContain('Approve the closing posts')
        expect(reminder?.text).toContain('(due ')
        expect((await call('DELETE', `/${offId}`)).status).toBe(200)
        expect(await off.store.read(offId)).toBeNull()
    } finally {
        await off.close()
    }
})

const bobDot = async () => {
    const bob = await world.signUp('Bob')
    const workspaceId = (await world.access.getProjectWorkspaceId(garden.id))!
    await seedWorkspaceMember(world.database, workspaceId, bob.id)
    await world.access.grantProjectUserAccess({
        projectId: garden.id,
        userId: bob.id,
        role: 'editor',
        actorUserId: world.ada.id,
    })
    const made = await call(
        'POST',
        '',
        { name: 'Mo', face: 'leaf', projects: [garden.id] },
        bob.cookie
    )
    expect(made.status).toBe(201)
    await world.server.life.settled()
    return { bob, dotId: made.body.id as string }
}

const draftAndCard = async (bobId: string, bobDotId: string, text: string) => {
    world.mind = ({ results }) =>
        results.length === 0
            ? {
                  call: 'create_draft',
                  args: { project: 'Rainfall', channels: ['Rainfall News'], text },
              }
            : 'Here.'
    await world.server.life.write(bobId, bobDotId, 'Write about the frost')
    await world.server.life.settled()
    const publicationId = (await world.rows.made(bobDotId)).split(' ').at(-1)!
    world.mind = ({ results }) =>
        results.length === 0
            ? {
                  call: 'schedule_publications',
                  args: {
                      project: 'Rainfall',
                      publications: [publicationId],
                      time: '2027-01-06 09:30',
                  },
              }
            : 'Wednesday, if it suits you.'
    await world.server.life.write(bobId, bobDotId, 'What about Wednesday?')
    await world.server.life.settled()
    const card = (await world.server.life.lines(bobId, bobDotId)).cards.at(-1)!
    expect(card.state).toBe('waiting')
    return { publicationId, card }
}

const asViewer = async (bobId: string) =>
    world.access.grantProjectUserAccess({
        projectId: garden.id,
        userId: bobId,
        role: 'viewer',
        actorUserId: world.ada.id,
    })

test('taking back a refused draft needs the editor role, read at that moment', async () => {
    const { bob, dotId: bobDotId } = await bobDot()
    const { card } = await draftAndCard(bob.id, bobDotId, 'Frost tonight')
    world.mind = () => 'Fine.'
    expect(
        (await call('POST', `/${bobDotId}/cards/${card.id}`, { allow: false }, bob.cookie)).status
    ).toBe(200)
    await world.server.life.settled()
    await asViewer(bob.id)
    const restored = await call(
        'POST',
        `/${bobDotId}/cards/${card.id}/restore`,
        undefined,
        bob.cookie
    )
    expect(restored.status).toBe(400)
    expect(restored.body.error.message).toBe(
        'An editor project role is required for this operation'
    )
    const kept = JSON.parse((await world.rows.card(bobDotId, card.id))!.kept!)
    expect(kept.taken).toBeUndefined()
})

test('a refused draft stays in the project when its person may no longer write there', async () => {
    const { bob, dotId: bobDotId } = await bobDot()
    const { publicationId, card } = await draftAndCard(bob.id, bobDotId, 'Frost tonight')
    world.mind = () => 'Fine.'
    await asViewer(bob.id)
    expect(
        (await call('POST', `/${bobDotId}/cards/${card.id}`, { allow: false }, bob.cookie)).status
    ).toBe(200)
    await world.server.life.settled()
    expect(await world.rows.publication(publicationId)).not.toBeNull()
    const kept = JSON.parse((await world.rows.card(bobDotId, card.id))!.kept!)
    expect(kept.texts).toMatchObject([{ text: 'Frost tonight' }])
})

test('a key for one project does not see a bot assigned to none', async () => {
    const empty = await call('POST', '', { name: 'Noa', face: 'sky', projects: [] })
    expect(empty.status).toBe(201)
    const made = await world.server.request(world.ada.cookie, 'POST', '/api/api-keys', {
        name: 'Rainfall only',
        projectIds: [garden.id],
        actionAccess: [
            'bot:read',
            'bot:write',
            'project:manage',
            'publication:manage',
            'publication:dispatch',
            'publication:delete',
        ],
    })
    expect(made.status).toBe(201)
    const token = made.body.token as string
    const withKey = (method: string, path: string, body?: unknown) =>
        world.server.app.handle(
            new Request(`http://localhost:3000${path}`, {
                method,
                headers: {
                    origin: 'http://localhost:3000',
                    authorization: `Bearer ${token}`,
                    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
                },
                body: body === undefined ? undefined : JSON.stringify(body),
            })
        )
    expect((await withKey('GET', `/api/assistant/dots/${empty.body.id}`)).status).toBe(404)
    expect((await withKey('GET', `/api/assistant/dots/${id}`)).status).toBe(200)
    const list = (await (await withKey('GET', '/api/assistant/dots')).json()) as {
        dots: { name: string }[]
    }
    expect(list.dots.map(item => item.name)).toEqual(['Jo'])
    expect(
        (await withKey('POST', '/api/assistant/dots', { name: 'Pim', face: 'moss', projects: [] }))
            .status
    ).toBe(404)
    expect((await call('GET', `/${empty.body.id}`)).status).toBe(200)
})
