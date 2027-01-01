import { expect, test } from 'bun:test'

import { arrivedLineId, createBotOutbox, type WaitingMessage } from './bot-outbox'
import type { KeyValueStorage } from './storage'

function memory(): KeyValueStorage {
    const files = new Map<string, string>()
    return {
        getItem: async key => files.get(key) ?? null,
        setItem: async (key, value) => void files.set(key, value),
        removeItem: async key => void files.delete(key),
    }
}
const written = (text: string, account = 'ana'): WaitingMessage => ({
    id: text,
    account,
    botId: 'jo',
    text,
    language: 'fr',
    at: 1,
    after: 7,
})
const texts = (outbox: ReturnType<typeof createBotOutbox>) =>
    outbox.current().map(({ text }) => text)
const taken = { taken: true } as const

test('what was written without a network leaves in order, once, even after the app was closed', async () => {
    const storage = memory()
    const before = createBotOutbox(storage)
    await before.keep(written('first'))
    await before.keep(written('second'))

    const outbox = createBotOutbox(storage)
    const left: string[] = []
    const send = async ({ text }: WaitingMessage) => {
        left.push(text)
        return taken
    }
    await outbox.flush('ana', send)
    await outbox.flush('ana', send)
    expect(left).toEqual(['first', 'second'])
    expect(texts(outbox)).toEqual([])
})

test('the line drops halfway: the rest waits, in its order', async () => {
    const outbox = createBotOutbox(memory())
    await outbox.keep(written('first'))
    await outbox.keep(written('second'))
    await outbox.flush('ana', async ({ text }) => (text === 'first' ? taken : { taken: false }))
    expect(texts(outbox)).toEqual(['second'])
})

test('a refused message stays and says so, and the next one still leaves', async () => {
    const outbox = createBotOutbox(memory())
    await outbox.keep(written('refused'))
    await outbox.keep(written('fine'))
    await outbox.flush('ana', async ({ text }) => {
        if (text === 'refused') throw new Error('over the budget')
        return taken
    })
    expect(outbox.current()).toMatchObject([{ text: 'refused', refused: true }])
    await outbox.drop('refused')
    expect(texts(outbox)).toEqual([])
})

test('another account sends nothing of what this one wrote', async () => {
    const outbox = createBotOutbox(memory())
    await outbox.keep(written('mine'))
    await outbox.flush('zoe', async () => taken)
    expect(texts(outbox)).toEqual(['mine'])
})

test('a message the server took without having said so is not sent twice', () => {
    const line = (id: number, author: 'person' | 'dot', text: string) => ({ id, author, text })
    expect(arrivedLineId(written('hello'), [line(8, 'person', 'hello')])).toBe(8)
    // The same words from before are another message.
    expect(arrivedLineId(written('hello'), [line(6, 'person', 'hello')])).toBeNull()
    expect(arrivedLineId(written('hello'), [line(8, 'dot', 'hello')])).toBeNull()
})

/**
 * The send closure of the app, over a fake server line list: a message the
 * server already holds past `after` is not written again, and its line
 * counts as taken with that line's id.
 */
function fakeServer() {
    const lines: { id: number; author: 'person' | 'dot'; text: string }[] = [
        { id: 7, author: 'dot', text: 'hi' },
    ]
    let nextId = 8
    const send = async (message: WaitingMessage) => {
        const found = arrivedLineId(
            message,
            lines.filter(line => line.id > message.after)
        )
        if (found !== null) return { taken: true, lineId: found }
        const line = { id: nextId, author: 'person' as const, text: message.text }
        nextId += 1
        lines.push(line)
        return { taken: true, lineId: line.id }
    }
    return { lines, send }
}

test('the same words written twice without a network both leave', async () => {
    const outbox = createBotOutbox(memory())
    await outbox.keep({ ...written('ok'), id: 'one' })
    await outbox.keep({ ...written('ok'), id: 'two' })
    const server = fakeServer()
    await outbox.flush('ana', server.send)
    expect(server.lines.filter(({ author }) => author === 'person')).toHaveLength(2)
    expect(texts(outbox)).toEqual([])
})

test('a lost answer sends nothing twice, also for the message behind it', async () => {
    const outbox = createBotOutbox(memory())
    await outbox.keep({ ...written('ok'), id: 'one' })
    await outbox.keep({ ...written('ok'), id: 'two' })
    const server = fakeServer()
    // The first attempt reaches the server but its answer is lost.
    let lost = true
    const flaky = async (message: WaitingMessage) => {
        const answer = await server.send(message)
        if (lost) {
            lost = false
            return { taken: false }
        }
        return answer
    }
    await outbox.flush('ana', flaky)
    await outbox.flush('ana', server.send)
    expect(server.lines.filter(({ author }) => author === 'person')).toHaveLength(2)
    expect(texts(outbox)).toEqual([])
})
