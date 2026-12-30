import type { DotLine } from '@postdot/core/bot-conversation'

import type { KeyValueStorage } from './storage'

/** What was written to a bot while nobody answered. It waits here, and leaves in its order. */
export interface WaitingMessage {
    readonly id: string
    readonly account: string
    readonly botId: string
    readonly text: string
    readonly language: string
    readonly at: number
    /** The last line known when it was written: the server may have it without having said so. */
    readonly after: number
    /** The server answered, and did not take it. */
    readonly refused?: boolean
}

const KEY = 'postdot.bots.waiting'
const NOTHING: readonly WaitingMessage[] = []

const isMessage = (value: unknown): value is WaitingMessage => {
    if (typeof value !== 'object' || value === null) return false
    const item = value as Record<string, unknown>
    return (
        ['id', 'account', 'botId', 'text', 'language'].every(
            name => typeof item[name] === 'string'
        ) &&
        typeof item.at === 'number' &&
        typeof item.after === 'number'
    )
}

/** Whether a message reached the conversation, though its answer never came. */
export const arrived = (
    { text, after }: Pick<WaitingMessage, 'text' | 'after'>,
    lines: readonly Pick<DotLine, 'id' | 'author' | 'text'>[]
): boolean => lines.some(line => line.id > after && line.author === 'person' && line.text === text)

export function createBotOutbox(storage: KeyValueStorage) {
    let kept: readonly WaitingMessage[] = NOTHING
    const listeners = new Set<() => void>()
    // One change at a time: a message kept while others leave must not be overwritten.
    let turn: Promise<unknown> = (async () => {
        try {
            const stored: unknown = JSON.parse((await storage.getItem(KEY)) ?? '[]')
            if (Array.isArray(stored)) show([...stored.filter(isMessage), ...kept])
        } catch {
            // Nothing readable waits.
        }
    })()
    function show(next: readonly WaitingMessage[]) {
        kept = next
        for (const listener of listeners) listener()
    }
    async function write(next: readonly WaitingMessage[]) {
        show(next)
        await (
            next.length === 0 ? storage.removeItem(KEY) : storage.setItem(KEY, JSON.stringify(next))
        ).catch(() => undefined)
    }
    const next = <T>(work: () => Promise<T>): Promise<T> => {
        const done = turn.then(work, work)
        turn = done.catch(() => undefined)
        return done
    }
    return {
        current: () => kept,
        subscribe(listener: () => void): () => void {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
        keep: (message: WaitingMessage) => next(() => write([...kept, message])),
        drop: (id: string) => next(() => write(kept.filter(item => item.id !== id))),
        /**
         * Sends what this account left, oldest first. `send` answers false when nobody answered:
         * the rest waits with it. What the server refuses stays, for the person to take back.
         */
        flush: (account: string, send: (message: WaitingMessage) => Promise<boolean>) =>
            next(async () => {
                const refused = new Set<string>()
                for (;;) {
                    const message = kept.find(
                        item => item.account === account && !refused.has(item.id)
                    )
                    if (message === undefined) return
                    let taken: boolean
                    try {
                        taken = await send(message)
                    } catch {
                        refused.add(message.id)
                        await write(
                            kept.map(item => (item === message ? { ...item, refused: true } : item))
                        )
                        continue
                    }
                    if (!taken) return
                    await write(kept.filter(({ id }) => id !== message.id))
                }
            }),
    }
}
