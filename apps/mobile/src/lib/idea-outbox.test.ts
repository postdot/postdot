import { describe, expect, test } from 'bun:test'

import { createIdeaOutbox, type WaitingIdea } from './idea-outbox'
import type { KeyValueStorage } from './storage'

function memory(): KeyValueStorage {
    const files = new Map<string, string>()
    return {
        getItem: async key => files.get(key) ?? null,
        setItem: async (key, value) => void files.set(key, value),
        removeItem: async key => void files.delete(key),
    }
}

const idea = (text: string, account = 'ana'): WaitingIdea => ({ account, projectId: 'p', text })

describe('ideas written without a network', () => {
    test('leave in order once the server answers, and only once', async () => {
        const outbox = createIdeaOutbox(memory())
        await Promise.all([outbox.keep(idea('first')), outbox.keep(idea('second'))])
        const left: string[] = []
        const send = async ({ text }: WaitingIdea) => left.push(text) > 0
        expect(await outbox.flush('ana', send)).toBe(2)
        expect(await outbox.flush('ana', send)).toBe(0)
        expect(left).toEqual(['first', 'second'])
    })

    test('wait when the line drops halfway, without sending the first again', async () => {
        const outbox = createIdeaOutbox(memory())
        await outbox.keep(idea('first'))
        await outbox.keep(idea('second'))
        const left: string[] = []
        await outbox.flush('ana', async ({ text }) => {
            if (text === 'second') throw new Error('offline')
            return left.push(text) > 0
        })
        await outbox.flush('ana', async ({ text }) => left.push(text) > 0)
        expect(left).toEqual(['first', 'second'])
    })

    test('one the server refuses stays and blocks nobody, and accounts never mix', async () => {
        const outbox = createIdeaOutbox(memory())
        await outbox.keep(idea('refused'))
        await outbox.keep(idea('of bob', 'bob'))
        await outbox.keep(idea('fine'))
        const seen: string[] = []
        const send = async ({ text }: WaitingIdea) => {
            seen.push(text)
            return text !== 'refused'
        }
        expect(await outbox.flush('ana', send)).toBe(1)
        await outbox.flush('ana', send)
        expect(seen).toEqual(['refused', 'fine', 'refused'])
    })

    test('preserves the same clientRequestId across lost-answer retries', async () => {
        const outbox = createIdeaOutbox(memory())
        await outbox.keep({
            account: 'ana',
            projectId: 'p',
            text: 'offline thought',
            clientRequestId: 'req-12345678',
        })
        const keys: (string | undefined)[] = []
        await outbox.flush('ana', async item => {
            keys.push(item.clientRequestId)
            throw new Error('lost response')
        })
        await outbox.flush('ana', async item => {
            keys.push(item.clientRequestId)
            return true
        })
        expect(keys).toEqual(['req-12345678', 'req-12345678'])
    })
})
