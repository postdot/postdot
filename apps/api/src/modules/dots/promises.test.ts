// cspell:ignore Léa Rappelle dans appeler d’appeler Réglages Approuver les deux derniers posts prévu
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { openDotWorld, type DotWorld, type Reply, type Seen } from './life-fixture'

const minute = 60_000
const hour = 60 * minute
const day = 24 * hour

let world: DotWorld
let garden: { id: string; channel: string }
let dotId: string

const view = () => world.server.life.lines(world.ada.id, dotId, undefined, 100)
const lines = async () => (await view()).lines
const last = async () => (await lines()).at(-1)!
const said = async () =>
    (await lines()).filter(line => line.kind === 'said').map(line => `${line.author}: ${line.text}`)
const say = async (text: string) => {
    await world.server.life.write(world.ada.id, dotId, text)
    await world.server.life.settled()
}
const reminders = async () => (await world.rows.wakeups(dotId)).filter(item => item.asked)
const arrived = async () => (await lines()).filter(line => line.cause?.includes('"reminder"'))
/** One call, then an answer. */
const calls =
    (call: string, args: Record<string, unknown>, then = 'At 8:10 pm, then.') =>
    ({ results }: Seen): Reply =>
        results.length === 0 ? { call, args } : then
/** Asks for a reminder, which the bot sets. */
const ask = async (args: Record<string, unknown> = { in_minutes: 10 }) => {
    world.mind = calls('remind', { what: 'Approve the two closing posts', ...args })
    await say('Remind me in 10 minutes to approve the two closing posts')
    world.mind = () => ''
}

beforeEach(async () => {
    world = await openDotWorld()
    garden = await world.project('Rainfall')
    world.mind = () => 'Hello, I am Jo.'
    dotId = (
        await world.server.life.create(world.ada.id, {
            name: 'Jo',
            face: 'moss',
            projects: [garden.id],
        })
    ).id
    await world.server.life.settled()
    world.seen.length = 0
})
afterEach(async () => {
    await world.close()
    expect(world.errors).toEqual([])
})

describe('a reminder they asked for', () => {
    test('arrives at its minute, in its words, and rings', async () => {
        await ask()
        expect(world.seen.at(-1)!.results[0]).toContain('2027-01-04 20:10')
        await world.later(9 * minute)
        expect(await arrived()).toEqual([])
        world.clock += minute
        await world.server.life.reminders()
        expect(await arrived()).toMatchObject([
            { author: 'dot', text: 'Approve the two closing posts' },
        ])
        expect(world.sent).toEqual([{ line: (await arrived())[0]!.id, at: world.clock }])
        await world.later(day)
        expect(await arrived()).toHaveLength(1)
        expect(await reminders()).toEqual([])
        await say('Which posts?')
        expect(world.seen.at(-1)!.turn).toContain('since your last turn, as they had asked')
    })

    test('stays when they leave, whatever the bot does with it', async () => {
        await ask()
        const [reminder] = await reminders()
        const id = reminder!.id.replaceAll('-', '').slice(0, 6)
        const wants: unknown[] = []
        world.small = async ({ system, user }) => {
            if (system.includes('A reminder is a promise')) wants.push(JSON.parse(user))
            return { text: '{"cancel":false}' }
        }
        for (const attempt of [
            calls('stop_waking', { id }, '[seen]'),
            calls('remind', { id, what: 'Later', in_minutes: 9_000 }, '[seen]'),
            calls('set_wakeup', { id, rhythm: 'once', at: '2027-02-01 09:00', why: 'x' }, '[seen]'),
        ]) {
            world.mind = attempt
            await say('I am leaving for a week. Do not write unless something is broken')
            expect(world.seen.at(-1)!.results[0]).toContain('they asked for')
        }
        expect(wants).toHaveLength(2)
        expect(wants[0]).toMatchObject({ reminder: 'Approve the two closing posts' })
        world.mind = () => ''
        await world.later(10 * minute)
        expect(await arrived()).toHaveLength(1)
        expect(world.sent).toHaveLength(1)
    })

    test('goes when they ask, or when they remove it', async () => {
        await ask()
        const [reminder] = await reminders()
        world.small = async () => ({ text: '{"cancel":true}' })
        world.mind = calls('stop_waking', { id: reminder!.id }, 'Gone.')
        await say('Never mind the reminder')
        expect(await reminders()).toEqual([])
        await ask()
        await world.server.life.removeWaking(world.ada.id, dotId, (await reminders())[0]!.id)
        await world.later(day)
        expect(await arrived()).toEqual([])
    })

    test('comes after a restart, late rather than never, and only once', async () => {
        await ask()
        await world.server.runtime()!.close()
        const next = world.openServer()
        const other = world.openServer()
        try {
            world.clock += 3 * hour
            await Promise.all([next.life.reminders(), other.life.reminders()])
            const found = await arrived()
            expect(found).toHaveLength(1)
            // It says when it was due.
            expect(JSON.parse(found[0]!.cause!)).toMatchObject({
                at: world.clock - 3 * hour + 10 * minute,
            })
        } finally {
            await next.runtime()!.close()
            await other.runtime()!.close()
        }
    })

    test.each([
        ['paused', () => world.server.life.pause(world.ada.id, dotId)],
        [
            'over its monthly limit',
            () => world.server.memory.update(world.ada.id, dotId, { monthlyTokens: 0 }),
        ],
        [
            'without a budget left',
            () => world.usage.updateBudgetSettings({ monthlyInstallationTokenCap: 1 }),
        ],
        [
            'stopped by an administrator',
            () => world.usage.updateBudgetSettings({ automationsPaused: true }),
        ],
    ] as const)('arrives from a bot %s, without its model', async (_, happens) => {
        await ask()
        await happens()
        world.seen.length = 0
        await world.later(10 * minute)
        expect(await arrived()).toHaveLength(1)
        expect(world.sent).toHaveLength(1)
        expect(world.seen).toEqual([])
    })

    test('rings at night when they named the hour, and waits for the morning when they did not', async () => {
        // 11 pm in Paris, where the quiet hours run from 9 pm to 8 am.
        const at = '2027-01-04 23:00'
        await ask({ at, hour_named: true })
        const night = (await reminders())[0]!.nextAt
        await ask({ at, hour_named: false })
        const morning = (await reminders()).find(item => item.nextAt !== night)!.nextAt
        expect(morning - night).toBe(9 * hour)
        await world.later(night - world.clock)
        expect(world.sent.map(({ at: ring }) => ring)).toEqual([night])
        await world.later(morning - world.clock)
        expect(world.sent.map(({ at: ring }) => ring)).toEqual([night, morning])
    })

    test('may be a minute away, and comes back when it repeats', async () => {
        await ask({ in_minutes: 1 })
        await world.later(minute)
        expect(await arrived()).toHaveLength(1)
        await ask({ rhythm: 'daily', at: '09:00' })
        await world.later(day)
        await world.later(day)
        expect(await arrived()).toHaveLength(3)
    })

    test('a daily reminder in a swallowed hour comes at the first valid minute', async () => {
        // Saturday 2026-03-28, 10:00 in Paris; the clock jumps 02:00 to 03:00 that night.
        world.clock = Date.UTC(2026, 2, 28, 9)
        await ask({ rhythm: 'daily', at: '02:30' })
        expect(await arrived()).toHaveLength(0)
        await world.later(Date.UTC(2026, 2, 29, 2) - world.clock)
        expect(await arrived()).toHaveLength(1)
        await world.later(day)
        expect(await arrived()).toHaveLength(2)
    })

    test('after the zone changes, a daily reminder comes at the new zone hour, not the old instant', async () => {
        // 07:00 UTC is 08:00 in Paris and 02:00 in New York. The daily 09:00 was saved in Paris.
        world.clock = Date.UTC(2027, 0, 5, 7)
        await ask({ rhythm: 'daily', at: '09:00' })
        await world.database.sql
            .statement(`update projects set time_zone = 'America/New_York' where id = ?1`)
            .run(garden.id)
        await world.later(30 * minute)
        await world.later(30 * minute)
        // 09:00 in Paris has passed; the reminder is waiting for 09:00 in New York.
        expect(await arrived()).toHaveLength(0)
        await world.later(6 * hour)
        expect(await arrived()).toHaveLength(1)
    })

    test('does not make the bot wait before it may write', async () => {
        await ask()
        await world.later(10 * minute)
        const publicationId = await world.post(garden, 'The frost alert is here', 'published')
        world.mind = calls('tell', { text: 'Lea asks whether the frost comes back on Sunday.' }, '')
        await world.comment(garden, publicationId, 'Does the frost come back on Sunday?')
        await world.later(hour)
        expect((await said()).at(-1)).toBe('dot: Lea asks whether the frost comes back on Sunday.')
    })

    test('promised and not set, the bot looks again before they read it', async () => {
        world.mind = ({ turn, results }) =>
            !turn.includes('no reminder was set')
                ? 'I will remind you at 8:10 pm.'
                : results.length === 0
                  ? { call: 'remind', args: { what: 'Call Lea', in_minutes: 10 } }
                  : 'At 8:10 pm, it is set.'
        await say('Rappelle-moi dans 10 minutes d’appeler Léa')
        expect((await said()).at(-1)).toBe('dot: At 8:10 pm, it is set.')
        expect(await said()).toHaveLength(3)
        expect(await reminders()).toHaveLength(1)
    })
})

describe('what waits on a card', () => {
    const publish = async (text: string) => {
        world.mind = calls(
            'create_draft',
            { project: 'Rainfall', channels: ['Rainfall News'], text },
            'Here is a text.'
        )
        await say('Write about the frost')
        return (await world.rows.made(dotId)).split(' ').at(-1)!
    }
    const propose = async (publicationId: string, then = 'Wednesday morning, if it suits you.') => {
        world.mind = calls(
            'schedule_publications',
            { project: 'Rainfall', publications: [publicationId], time: '2027-01-06 09:30' },
            then
        )
        await say('What about Wednesday?')
        return (await view()).cards.at(-1)!
    }
    const refuse = (cardId: string, reason?: string) =>
        world.server.life.answerCard(world.ada.id, dotId, cardId, {
            allow: false,
            ...(reason === undefined ? {} : { reason }),
        })

    test('is never said to be done', async () => {
        const id = await publish('Frost tonight')
        world.mind = ({ turn, results }) =>
            turn.includes('it is not: a card still waits')
                ? 'Wednesday morning, when you accept.'
                : results.length === 0
                  ? {
                        call: 'schedule_publications',
                        args: {
                            project: 'Rainfall',
                            publications: [id],
                            time: '2027-01-06 09:30',
                        },
                    }
                  : 'Moved to Wednesday morning.'
        await say('What about Wednesday?')
        expect((await said()).at(-1)).toBe('dot: Wednesday morning, when you accept.')
        expect(await said()).not.toContain('dot: Moved to Wednesday morning.')
        // Once accepted, it may say so.
        const card = (await view()).cards.at(-1)!
        await world.server.life.answerCard(world.ada.id, dotId, card.id, { allow: true })
        await world.server.life.settled()
        world.mind = () => 'It is planned for Wednesday.'
        await say('So?')
        expect((await said()).at(-1)).toBe('dot: It is planned for Wednesday.')
    })

    test('a refused draft goes away, and comes back when they want it', async () => {
        const id = await publish('Frost tonight')
        const card = await propose(id)
        world.mind = () => 'Fine.'
        await refuse(card.id, 'We found one')
        await world.server.life.settled()
        expect(await world.rows.publication(id)).toBeNull()
        const refused = (await view()).cards.find(item => item.id === card.id)!
        expect(refused).toMatchObject({ kept: true, texts: [{ text: 'Frost tonight' }] })
        const restore = () => world.server.life.takeBack(world.ada.id, dotId, card.id)
        const { publicationId } = await restore()
        expect(await world.rows.publication(publicationId)).toMatchObject({
            state: 'draft',
            text: 'Frost tonight',
        })
        await expect(restore()).rejects.toThrow('not here any more')
        // It knows, and schedules that one instead of writing it again beside it.
        const { known } = await world.server.memory.context(dotId, { subject: 'frost' })
        expect(known).toContain(`publication ${publicationId}`)
        expect(known).not.toContain('They refused')
        expect((await view()).cards.find(item => item.id === card.id)).toMatchObject({
            kept: false,
            state: 'refused',
        })
    })

    test('a draft translated only by the bot goes away with its card', async () => {
        const id = await publish('Frost tonight')
        const card = await propose(id)
        world.mind = calls(
            'edit_draft',
            { project: 'Rainfall', post: id, text: 'Expect frost overnight.' },
            'Done.'
        )
        await say('Reword it')
        expect((await world.rows.publication(id))!.text).toBe('Expect frost overnight.')
        await refuse(card.id)
        expect(await world.rows.publication(id)).toBeNull()
        expect((await view()).cards.find(item => item.id === card.id)).toMatchObject({
            kept: true,
            texts: [{ text: 'Expect frost overnight.' }],
        })
    })

    test('a draft they wrote, or changed, stays', async () => {
        const theirs = await world.post(garden, 'My own words')
        await refuse((await propose(theirs)).id)
        expect((await world.rows.publication(theirs))!.state).toBe('draft')
        const id = await publish('Frost tonight')
        const card = await propose(id)
        const editor = (await world.manual.getPublicationEditorState(garden.id, id, world.ada.id))!
        const changed = await world.server.request(
            world.ada.cookie,
            'PATCH',
            `/api/projects/${garden.id}/publications/${id}/draft`,
            {
                expectedRevision: editor.draft.revision,
                sourceContent: { body: { format: 'plain_text', text: 'Mine now' }, media: [] },
            }
        )
        expect(changed.status).toBe(200)
        world.mind = calls(
            'edit_draft',
            { project: 'Rainfall', post: id, text: 'Reworded again.' },
            'Done.'
        )
        await say('Reword it')
        expect((await world.rows.publication(id))!.text).toBe('Reworded again.')
        await refuse(card.id)
        expect((await world.rows.publication(id))!.state).toBe('draft')
    })
})

describe('being heard', () => {
    test('an answer to its question gets words', async () => {
        world.mind = () => 'Who is it for?'
        await say('Hello')
        world.mind = ({ turn }) =>
            turn.includes('They answered your question') ? 'Gardeners it is.' : '[seen]'
        await say('Gardeners, mostly')
        expect((await said()).at(-1)).toBe('dot: Gardeners it is.')
        world.mind = () => '[seen]'
        await say('Thanks')
        expect((await said()).at(-1)).toBe('person: Thanks')
    })

    test('what it kept from a message without an answer is known at once', async () => {
        world.mind = () => '[seen]'
        world.small = async () => ({
            text: JSON.stringify({
                changes: [
                    {
                        op: 'add',
                        kind: 'preference',
                        project: null,
                        text: 'Ada is away until 6 January 2027.',
                        expires: '2027-01-06',
                        m: 1,
                        quote: 'I am away until Wednesday',
                    },
                ],
            }),
        })
        await say('I am away until Wednesday')
        const { body } = await world.server.request(
            world.ada.cookie,
            'GET',
            `/api/assistant/dots/${dotId}/lines`
        )
        expect(body.lines.at(-1)).toMatchObject({
            text: 'I am away until Wednesday',
            kept: ['Ada is away until 6 January 2027.'],
        })
    })

    test('an answer they stop keeps what was written', async () => {
        world.mind = () => ({ starts: 'First the wheel, then the chain' })
        world.asked = Promise.withResolvers()
        await world.server.life.write(world.ada.id, dotId, 'Tell me everything')
        await world.asked.promise
        // Its first words are on their way.
        const dot = await world.store.read(dotId)
        const written = Promise.withResolvers<void>()
        const end = new AbortController()
        void world.server.runtime()!.watch(
            world.ada.id,
            dot!.conversationId!,
            ({ partial }) => {
                if (partial?.append.includes('chain')) written.resolve()
            },
            end.signal,
            () => {}
        )
        await written.promise
        end.abort()
        await world.server.life.stop(world.ada.id, dotId)
        await world.server.life.settled()
        expect((await lines()).slice(-2)).toMatchObject([
            { kind: 'said', author: 'dot', text: 'First the wheel, then the chain' },
            { kind: 'notice', text: 'stopped' },
        ])
        expect((await last()).turnId).not.toBeNull()
    })

    test('it speaks of Studio in the language they read it in', async () => {
        const write = (language: string) =>
            world.server.request(
                world.ada.cookie,
                'POST',
                `/api/assistant/dots/${dotId}/messages`,
                { text: 'Where do I add a model?', language }
            )
        await write('fr')
        await world.server.life.settled()
        expect(world.seen.at(-1)!.system).toContain('Settings is “Réglages”')
        // What Postdot does not speak changes nothing.
        expect((await write('xx')).status).toBe(200)
        await world.server.life.settled()
        expect((await world.store.read(dotId))!.language).toBe('fr')
    })

    test('a time it copied from a tool reads as people say it', async () => {
        world.mind = () => 'It leaves on 2027-01-06 09:30.'
        await say('When does it leave')
        expect((await said()).at(-1)).toBe('dot: It leaves on Wednesday, January 6, 9:30 AM.')
    })
})

test('forgetting a fact can erase what was said of it', async () => {
    world.mind = () => 'Nice.'
    world.small = async () => ({
        text: JSON.stringify({
            changes: [
                {
                    op: 'add',
                    kind: 'about',
                    project: null,
                    text: 'Camille coordinates the volunteers on Saturday.',
                    m: 1,
                    quote: 'Camille coordinates the volunteers',
                },
            ],
        }),
    })
    await say('Camille coordinates the volunteers on Saturday')
    await world.server.work.learn(dotId)
    const { body } = await world.server.request(
        world.ada.cookie,
        'GET',
        `/api/assistant/dots/${dotId}/memory`
    )
    const forgotten = await world.server.request(
        world.ada.cookie,
        'DELETE',
        `/api/assistant/dots/${dotId}/memory/${body.entries[0].id}?messages=true`
    )
    expect(forgotten.body).toEqual({ forgotten: 1, erased: 1 })
    expect((await said()).join()).not.toContain('Camille')
    await say('Who coordinates them?')
    expect(world.seen.at(-1)!.all).not.toContain('Camille')
})

describe('the bots of a person', () => {
    const propose = async (name: string) => {
        world.mind = calls('create_bot', { name }, 'There.')
        await say('Make me a bot for the comments')
        return world.seen.at(-1)!.results[0]!
    }

    test('a new one never has the name of somebody here', async () => {
        const publicationId = await world.post(garden, 'The frost alert is here', 'published')
        await world.comment(garden, publicationId, 'Nice')
        // The comment is from lea.test, and Ada is the person herself.
        for (const name of ['Lea', 'Léa', 'Ada']) expect(await propose(name)).toContain('such as')
        expect((await view()).cards).toEqual([])
        expect(await propose('Mina')).toContain('Not created yet')
    })

    test('are as many as the administrator allows', async () => {
        const create = (name: string) =>
            world.server.request(world.ada.cookie, 'POST', '/api/assistant/dots', {
                name,
                face: 'ink',
                projects: [garden.id],
            })
        await world.usage.updateBudgetSettings({ botsPerPerson: 2 })
        expect((await create('A')).status).toBe(201)
        expect((await create('B')).body.error.code).toBe('dot_limit')
        expect(await propose('Mina')).toContain('one person may have 2')
        const { body } = await world.server.request(world.ada.cookie, 'GET', '/api/assistant/dots')
        expect(body.most).toBe(2)
        await world.usage.updateBudgetSettings({ botsPerPerson: 3 })
        expect((await create('B')).status).toBe(201)
        await world.server.life.settled()
    })
})

test('a late reminder says when it was due, in the language of the person', async () => {
    const frId = (
        await world.server.life.create(
            world.ada.id,
            { name: 'Mo', face: 'fern', projects: [garden.id] },
            { language: 'fr' }
        )
    ).id
    await world.server.life.settled()
    await world.rows.saveWakeup(frId, {
        id: 'reminder-fr',
        rhythm: 'once',
        minute: 0,
        weekday: null,
        why: 'Approuver les deux derniers posts',
        nextAt: world.clock - 2 * hour,
        createdAt: world.clock - 3 * hour,
        asked: true,
        exact: true,
    })
    await world.server.life.reminders()
    const { lines } = await world.server.life.lines(world.ada.id, frId)
    const line = lines.at(-1)
    expect(line?.text).toContain('Approuver les deux derniers posts')
    expect(line?.text).toContain('(prévu le ')
    expect(line?.text).not.toContain('(due ')
})
