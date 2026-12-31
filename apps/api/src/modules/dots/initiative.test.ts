import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import type { BotInitiative } from '@postdot/core/bots'

import { openDotWorld, type DotWorld, type Mind } from './life-fixture'

/** How much a bot proposes by itself (ADR-120 §4). */

const minute = 60_000
const hour = 60 * minute
const day = 24 * hour

let world: DotWorld
let garden: { id: string; channel: string }
let dotId: string

const conversation = async () => await world.server.life.lines(world.ada.id, dotId, undefined, 200)
const said = async () =>
    (await conversation()).lines.flatMap(line =>
        line.kind === 'said' && line.author === 'dot' ? [line.text] : []
    )
const level = async () => (await world.store.read(dotId))!.initiative
const say = async (text: string) => {
    await world.server.life.write(world.ada.id, dotId, text)
    await world.server.life.settled()
}
const choose = async (initiative: BotInitiative) =>
    expect(
        (
            await world.server.request(world.ada.cookie, 'PATCH', `/api/assistant/dots/${dotId}`, {
                initiative,
            })
        ).status
    ).toBe(200)
const tells =
    (text: string): Mind =>
    ({ results }) =>
        results.length === 0 ? { call: 'tell', args: { text } } : 'Done.'

/** The bot is woken by a comment and proposes to plan a draft nobody asked about. */
async function proposes(text: string) {
    const publicationId = await world.post(garden, text)
    world.mind = ({ results }) =>
        results.length === 0
            ? {
                  call: 'schedule_publications',
                  args: {
                      project: garden.id,
                      publications: [publicationId],
                      time: '2027-03-20 09:30',
                  },
              }
            : 'Done.'
    await world.comment(garden, about, `About ${text}`)
    await world.later(hour)
    return (await world.rows.waitingCards(dotId)).at(-1)?.id
}
const refuse = async (cardId: string | undefined, reason?: string) => {
    world.mind = () => 'I see.'
    await world.server.life.answerCard(world.ada.id, dotId, cardId!, {
        allow: false,
        ...(reason === undefined ? {} : { reason }),
    })
    await world.server.life.settled()
}
let about: string

beforeEach(async () => {
    world = await openDotWorld()
    garden = await world.project('Rainfall')
    about = await world.post(garden, 'The garden is open', 'published')
    dotId = (
        await world.server.life.create(world.ada.id, {
            name: 'Jo',
            face: 'moss',
            projects: [garden.id],
        })
    ).id
    await world.server.life.settled()
    world.clock += hour
    world.seen.length = 0
})
afterEach(async () => {
    await world.close()
    expect(world.errors).toEqual([])
})

describe('it moves by itself', () => {
    test('three proposals refused without a word: one step down, said once', async () => {
        await refuse(await proposes('The first frost'))
        await refuse(await proposes('The second frost'))
        expect(await level()).toBe('some')
        const before = (await said()).length
        await refuse(await proposes('The third frost'))
        expect(await level()).toBe('little')
        expect(await said()).toHaveLength(before + 1)
        expect(world.sent).toEqual([])
        await world.later(5 * day)
        expect(await said()).toHaveLength(before + 1)
    })

    test('what it did meanwhile, named in plain words, changes nothing', async () => {
        for (const text of ['One', 'Two', 'Three']) {
            const refused = await proposes(`${text} frost`)
            await world.rows.addLine({
                dotId,
                kind: 'did',
                author: 'dot',
                text: 'create_draft',
                cause: 'A word for beginners',
                projectId: garden.id,
                turnId: null,
                cardId: null,
                callId: null,
                saidAt: world.clock,
            })
            await refuse(refused)
        }
        expect(await level()).toBe('little')
    })

    test('a refusal that says what is wrong with the post is no sign', async () => {
        await refuse(await proposes('The first frost'))
        await refuse(await proposes('The second frost'), 'Too long')
        await refuse(await proposes('The third frost'))
        await refuse(await proposes('The fourth frost'))
        expect(await level()).toBe('some')
    })

    test('what they asked for and refused is no sign either', async () => {
        for (const text of ['One', 'Two', 'Three']) {
            const publicationId = await world.post(garden, `${text} for the garden`)
            world.mind = ({ results }) =>
                results.length === 0
                    ? {
                          call: 'schedule_publications',
                          args: {
                              project: garden.id,
                              publications: [publicationId],
                              time: '2027-03-20 09:30',
                          },
                      }
                    : 'On Saturday then, if that suits you.'
            await say(`Write a post about ${text}`)
            await refuse((await world.rows.waitingCards(dotId)).at(-1)?.id)
        }
        expect(await level()).toBe('some')
    })

    test('messages left without a word lower it; an answer to one of them keeps it', async () => {
        const leaves = async (answers: boolean) => {
            for (const text of ['The roses bloom', 'Bees came back', 'A path is ready']) {
                world.mind = tells(text)
                await world.comment(garden, about, text)
                await world.later(4 * day)
                world.mind = () => 'You are welcome.'
                if (answers) await say('Thank you')
            }
            world.mind = () => 'Nothing.'
            await world.comment(garden, about, 'One more')
            await world.later(3 * day)
        }
        await leaves(true)
        expect(await level()).toBe('some')
        await leaves(false)
        expect(await level()).toBe('little')
    })

    test('a level the person chose stays, whatever they refuse', async () => {
        await choose('some')
        for (const text of ['One', 'Two', 'Three']) await refuse(await proposes(`${text} frost`))
        expect(await level()).toBe('some')
    })
})

describe('their words move it', () => {
    const calls =
        (args: Record<string, unknown>): Mind =>
        ({ results }) =>
            results.length === 0 ? { call: 'set_initiative', args } : 'I will propose less.'

    test('too much is one step down, and the next answer already knows', async () => {
        world.mind = calls({ to: 'less', basis: 'you propose too much' })
        await say('Honestly, you propose too much.')
        expect(await level()).toBe('little')
        const [before, after] = world.seen
        expect(after!.system).not.toBe(before!.system)
        expect((await said()).at(-1)).toBe('I will propose less.')
    })

    test('words they never wrote move nothing, nor does a turn nobody started', async () => {
        world.mind = calls({ to: 'less', basis: 'stop proposing' })
        await say('Not this post, it is too long.')
        await world.comment(garden, about, 'you propose too much')
        world.mind = calls({ to: 'less', basis: 'you propose too much' })
        await world.later(hour)
        expect(await level()).toBe('some')
    })

    test('asking for ideas raises it, unless they had chosen the level; naming one always does', async () => {
        world.mind = calls({ to: 'more', basis: 'any ideas' })
        await say('Do you have any ideas?')
        expect(await level()).toBe('lot')
        await choose('little')
        await say('Do you have any ideas?')
        expect(await level()).toBe('little')
        world.mind = calls({ to: 'a_lot', basis: 'propose as much as you can' })
        await say('From now on, propose as much as you can.')
        expect(await level()).toBe('lot')
    })
})

describe('said and not written', () => {
    test('it is looked at again; a complaint about one post is left alone', async () => {
        world.mind = ({ turn, results }) =>
            !turn.includes('check by Postdot')
                ? 'Ok, I slow down.'
                : results.length === 0
                  ? { call: 'set_initiative', args: { to: 'less', basis: 'Tu m’en proposes trop' } }
                  : 'I propose less from now on.'
        await say('Ce post est trop long.')
        expect(await level()).toBe('some')
        await say('Tu m’en proposes trop.')
        expect(await level()).toBe('little')
        expect((await said()).at(-1)).toBe('I propose less from now on.')
    })
})

describe('what each level changes', () => {
    test('little: a warning leaves, an idea does not', async () => {
        await choose('little')
        world.small = async () => ({ text: '{"send":false,"why":"an idea"}' })
        world.mind = tells('Shall we thank them in a post?')
        await world.comment(garden, about, 'Lovely garden')
        await world.later(hour)
        expect(world.sent).toEqual([])
        world.small = async () => ({ text: '{"send":true,"why":"a warning"}' })
        world.mind = tells('Somebody says that the address in the post is wrong.')
        await world.comment(garden, about, 'This address is wrong')
        await world.later(hour)
        expect(await said()).toContain('Somebody says that the address in the post is wrong.')
    })

    test('little: no card nobody asked for, and what it may do alone it still does', async () => {
        await choose('little')
        expect(await proposes('The first frost')).toBeUndefined()
        await world.server.life.setPermissions(world.ada.id, dotId, garden.id, { write: 'alone' })
        world.mind = ({ results }) =>
            results.length === 0
                ? {
                      call: 'create_draft',
                      args: {
                          project: garden.id,
                          channels: ['Rainfall News'],
                          text: 'Watering at six',
                      },
                  }
                : 'Done.'
        await say('Write a draft about watering')
        expect((await conversation()).lines.some(line => line.text === 'create_draft')).toBe(true)
    })

    test('little: an answer that ends on a question is looked at again', async () => {
        await choose('little')
        world.mind = ({ turn }) =>
            turn.includes('check by Postdot')
                ? 'On Saturday at ten.'
                : 'At ten. Shall I write a post?'
        await say('When do we open?')
        expect((await said()).at(-1)).toBe('On Saturday at ten.')
    })

    test('a lot: after a quiet day it looks for an occasion, once, and not at night', async () => {
        await choose('lot')
        world.mind = () => 'Nothing worth it.'
        // 21:30 in Paris, a day later.
        world.clock = Date.UTC(2027, 0, 6, 20, 30)
        await world.later(0)
        expect(world.seen).toEqual([])
        await world.later(13 * hour)
        expect(world.seen).toHaveLength(1)
        await world.later(hour)
        expect(world.seen).toHaveLength(1)
        await choose('some')
        await world.later(6 * day)
        expect(world.seen).toHaveLength(1)
        // Stopped for a while, it does not come back with a pile of them.
        await choose('lot')
        await world.usage.updateBudgetSettings({ automationsPaused: true })
        await world.later(4 * day)
        await world.later(4 * day)
        expect(await world.rows.waitingHappenings(dotId)).toHaveLength(1)
    })
})

test('the page reads and changes it, and refuses a level that does not exist', async () => {
    const at = `/api/assistant/dots/${dotId}`
    expect((await world.server.request(world.ada.cookie, 'GET', at)).body.initiative).toBe('some')
    await choose('little')
    expect((await world.server.request(world.ada.cookie, 'GET', at)).body.initiative).toBe('little')
    const wrong = await world.server.request(world.ada.cookie, 'PATCH', at, { initiative: 'huge' })
    expect(wrong.status).toBe(400)
})
