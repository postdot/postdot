import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { openDotWorld, type DotWorld } from './life-fixture'
import { createDotReach } from './reach'
import { dotNotice, dotNoticeLocales } from './words'

const minute = 60_000

let world: DotWorld
let dotId: string
let alerts: string[]
let setUp: string[]
let outcomes: string[]
let sent: { channel: string; title: string; body: string; urlPath: string; face?: string }[]
let reach: ReturnType<typeof createDotReach>

beforeEach(async () => {
    world = await openDotWorld()
    dotId = (
        await world.server.life.create(world.ada.id, { name: 'Jo', face: 'moss', projects: [] })
    ).id
    await world.server.life.settled()
    alerts = ['email', 'ntfy']
    setUp = ['email', 'ntfy', 'telegram']
    outcomes = []
    sent = []
    reach = createDotReach({
        store: world.store,
        life: world.rows,
        now: () => world.clock,
        notifications: {
            getSettings: async () =>
                ({
                    channels: ['email', 'ntfy', 'telegram', 'mobile'].map(channel => ({
                        channel,
                        configured: setUp.includes(channel),
                    })),
                    preferences: ['email', 'ntfy', 'telegram', 'mobile'].map(channel => ({
                        channel,
                        eventKind: 'publication_failed',
                        enabled: alerts.includes(channel),
                    })),
                }) as never,
            resolveUserLanguage: async () => 'fr',
        },
        sender: {
            async sendMessage(_userId, channel, message) {
                sent.push({ channel, ...message })
                const outcome = outcomes.shift() ?? 'published'
                return outcome === 'published'
                    ? { type: 'published' }
                    : {
                          type: outcome as 'retryable_failure',
                          effectOccurred: false,
                          errorMessage: 'busy',
                      }
            },
        },
    })
})
afterEach(() => world.close())

async function message(text: string, at = world.clock, kind: 'said' | 'notice' = 'said') {
    const line = (await world.rows.addLine({
        dotId,
        kind,
        author: kind === 'said' ? 'dot' : 'postdot',
        text,
        cause: '{"kind":"wake","what":""}',
        projectId: null,
        turnId: null,
        cardId: null,
        callId: null,
        saidAt: world.clock,
    }))!
    await reach.reach(await world.server.memory.requireDot(dotId), line, at)
    await reach.pass()
}

describe('the channels of the person', () => {
    test('a message goes where their alerts go, once, and opens the conversation', async () => {
        await message('The frost alert deserves a post.')
        await reach.pass()
        expect(sent).toMatchObject([
            { channel: 'email', title: 'Jo', body: 'The frost alert deserves a post.' },
            { channel: 'ntfy', urlPath: `/dashboard/bots/${dotId}?line=2` },
        ])
    })

    test('a phone rings without any other alert, with the face of the bot', async () => {
        alerts = []
        setUp = ['email', 'mobile']
        await message('Hello')
        expect(sent).toMatchObject([{ channel: 'mobile', title: 'Jo', face: 'moss' }])
    })

    test('the choice made for the dot wins over the alerts, and never a channel that is not set up', async () => {
        await world.server.memory.update(world.ada.id, dotId, { channels: ['telegram', 'mobile'] })
        await message('Hello')
        expect(sent.map(item => item.channel)).toEqual(['telegram'])
    })

    test('nothing rings during the quiet hours, nor afterwards when they answered since', async () => {
        alerts = ['ntfy']
        await message('First', world.clock + 60 * minute)
        expect(sent).toEqual([])
        world.clock += minute
        await world.server.life.write(world.ada.id, dotId, 'I read it')
        await world.server.life.settled()
        world.clock += 60 * minute
        await reach.pass()
        expect(sent).toEqual([])
    })

    test('a channel that is busy is tried again, three times at most', async () => {
        alerts = ['ntfy']
        outcomes = ['retryable_failure', 'retryable_failure', 'retryable_failure']
        await message('Hello')
        for (let index = 0; index < 5; index++) {
            world.clock += 10 * minute
            await reach.pass()
        }
        expect(sent).toHaveLength(3)
    })

    test('what Postdot says itself is in the language of the person', async () => {
        alerts = ['ntfy']
        await message('ceiling', world.clock, 'notice')
        expect(sent[0]!.body).toBe(dotNotice('ceiling', 'Jo', 'fr'))
        expect(sent[0]!.body).not.toBe(dotNotice('ceiling', 'Jo', 'en'))
    })
})

test('the notices exist in every language, with the name', () => {
    expect(dotNoticeLocales).toHaveLength(21)
    for (const locale of dotNoticeLocales)
        for (const notice of ['ceiling', 'failed'])
            expect(dotNotice(notice, '$&Jo', locale)).toContain('$&Jo')
})
