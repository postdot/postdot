import { afterEach, expect, test } from 'bun:test'

import type { DotConversation, DotLine } from '@postdot/core/bot-conversation'

import type { SharedConnection } from './api'
import { botRows, forgetBotFact, listBots } from './bots'
import { queryCache, queryKeys } from './query-cache'
import type { Say } from './studio-messages'

const say: Say = (key, params) => [key, ...Object.values(params ?? {})].join(' ')
const at = (day: number, hour: number) => new Date(2026, 0, day, hour).getTime()
const line = (id: number, saidAt: number, more: Partial<DotLine> = {}): DotLine => ({
    id,
    kind: 'said',
    author: 'dot',
    text: `line ${id}`,
    cause: null,
    projectId: null,
    cardId: null,
    saidAt,
    ...more,
})
const conversation = (lines: readonly DotLine[]): DotConversation => ({
    lines,
    cards: new Map(),
    complete: true,
})
const projects = [
    { id: 'a', name: 'Atelier' },
    { id: 'b', name: 'Chorale' },
]

test('a day is named on its first line only, and a cause once a day above what it brought', () => {
    const cause = { kind: 'comment', what: 'Atelier' } as const
    const rows = botRows(
        conversation([
            line(1, at(5, 9), { cause }),
            line(2, at(5, 10), { cause }),
            line(3, at(6, 9), { cause }),
        ]),
        projects,
        'en',
        say
    )
    expect(rows.map(({ day }) => day !== null)).toEqual([true, false, true])
    expect(rows.map(row => row.cause !== null)).toEqual([true, false, true])
})

test('a project is named when the bot has several, the one of what is shown first', () => {
    const block = { kind: 'media-picture', projectId: 'b', mediaAssetId: 'm', name: 'x' } as const
    const lines = conversation([line(1, at(5, 9), { kind: 'did', projectId: 'a', block })])
    expect(botRows(lines, projects, 'en', say)[0]!.projectName).toBe('Chorale')
    expect(botRows(lines, projects.slice(1), 'en', say)[0]!.projectName).toBeNull()
})

const realFetch = globalThis.fetch
afterEach(() => {
    globalThis.fetch = realFetch
})
const connection: SharedConnection = {
    serverUrl: 'https://postdot.test',
    credentials: { kind: 'cookie', cookie: 'session=1' },
}
const answer = (status: number, body: object) => {
    globalThis.fetch = (async () => Response.json(body, { status })) as unknown as typeof fetch
}

test('a server without bots has none to show, and a server in trouble says so', async () => {
    answer(404, { error: { code: 'not_found', message: '' } })
    expect(await listBots(connection)).toBeNull()
    answer(500, { error: { code: 'internal', message: '' } })
    await expect(listBots(connection)).rejects.toMatchObject({ status: 500 })
})

test('what is erased with a fact leaves the older pages this phone kept', async () => {
    const key = queryKeys.botLines('jo')
    queryCache.set(
        key,
        conversation([line(1, at(1, 9), { text: 'the secret' }), line(2, at(1, 10))])
    )
    globalThis.fetch = (async (url: string) =>
        Response.json(
            url.includes('/lines') ? { lines: [line(2, at(1, 10))], cards: [] } : { ok: true }
        )) as unknown as typeof fetch
    await forgetBotFact(connection, 'jo', 'fact', true)
    expect(queryCache.peek<DotConversation>(key)?.lines.map(({ id }) => id)).toEqual([2])
})
