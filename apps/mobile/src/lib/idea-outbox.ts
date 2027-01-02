import type { KeyValueStorage } from './storage'

/**
 * Ideas written while the server did not answer. They wait on the phone, each
 * with the project it was written for, and leave in the order they came.
 */
export interface WaitingIdea {
    readonly account: string
    readonly projectId: string
    readonly text: string
    /** Stable key reused across retries so a lost server response never creates a duplicate. */
    readonly clientRequestId?: string
}

export function newIdeaRequestId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID()
    }
    return `idea-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

const KEY = 'postdot.ideas.waiting'

async function read(storage: KeyValueStorage): Promise<WaitingIdea[]> {
    try {
        const stored: unknown = JSON.parse((await storage.getItem(KEY)) ?? '[]')
        if (!Array.isArray(stored)) return []
        return stored
            .filter(
                (idea): idea is WaitingIdea =>
                    typeof idea === 'object' &&
                    idea !== null &&
                    ['account', 'projectId', 'text'].every(
                        name => typeof (idea as Record<string, unknown>)[name] === 'string'
                    )
            )
            .map(idea => ({
                account: idea.account,
                projectId: idea.projectId,
                text: idea.text,
                ...(typeof idea.clientRequestId === 'string' && idea.clientRequestId.length >= 8
                    ? { clientRequestId: idea.clientRequestId }
                    : {}),
            }))
    } catch {
        return []
    }
}

export function createIdeaOutbox(storage: KeyValueStorage) {
    // One change at a time: an idea kept while others leave must not be overwritten.
    let turn: Promise<unknown> = Promise.resolve()
    const next = <T>(work: () => Promise<T>): Promise<T> => {
        const done = turn.then(work, work)
        turn = done.catch(() => undefined)
        return done
    }
    const write = (ideas: readonly WaitingIdea[]) =>
        ideas.length === 0 ? storage.removeItem(KEY) : storage.setItem(KEY, JSON.stringify(ideas))

    return {
        /** What this account wrote for a project and did not send yet. */
        waiting: async (account: string, projectId: string): Promise<readonly string[]> =>
            (await read(storage))
                .filter(idea => idea.account === account && idea.projectId === projectId)
                .map(({ text }) => text),

        keep: (idea: WaitingIdea) =>
            next(async () =>
                write([
                    ...(await read(storage)),
                    {
                        ...idea,
                        clientRequestId: idea.clientRequestId ?? newIdeaRequestId(),
                    },
                ])
            ),

        /**
         * Sends what this account left, and stops when the server does not answer.
         * `send` answers false for an idea the server refuses: it stays on the
         * phone, since nobody was there to read why, and the next ones still leave.
         */
        flush: (account: string, send: (idea: WaitingIdea) => Promise<boolean>) =>
            next(async () => {
                let ideas = await read(storage)
                let sent = 0
                for (const idea of ideas.filter(item => item.account === account)) {
                    let taken: boolean
                    try {
                        taken = await send(idea)
                    } catch {
                        break
                    }
                    if (!taken) continue
                    sent += 1
                    ideas = ideas.filter(item => item !== idea)
                    await write(ideas)
                }
                return sent
            }),
    }
}
