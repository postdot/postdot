import type { ComposeDraftTimers } from './compose-draft'
import type { KeyValueStorage } from './storage'

/**
 * Typed words that were not sent yet, kept on the phone so closing the app
 * mid-message does not lose them. One draft per conversation and account,
 * text only: attachments and mentions stay screen state, as they always
 * were. Storage is the plain device storage the post composer uses, grouped
 * by account so sign-out can erase one account's drafts with one removal;
 * a forced session expiry keeps them, because the same person comes back.
 */
export interface MessageDraftScope {
    /** Account identity without a secret, as `accountOf` names it. */
    readonly account: string
    /** The conversation the words belong to, named by the screen. */
    readonly conversation: string
}

export interface MessageDraftStoreOptions {
    readonly debounceMs?: number
    readonly timers?: ComposeDraftTimers
}

const defaultTimers: ComposeDraftTimers = {
    setTimeout: (run, delayMs) => setTimeout(run, delayMs),
    clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

function keyFor(account: string): string {
    return `postdot.message-drafts.v1:${encodeURIComponent(account)}`
}

function parseMap(raw: string | null): Record<string, string> {
    if (raw === null) return {}
    try {
        const value: unknown = JSON.parse(raw)
        if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
        return Object.fromEntries(
            Object.entries(value).filter(([, text]) => typeof text === 'string')
        )
    } catch {
        return {}
    }
}

/**
 * Debounced writes over plain key-value storage, at the post composer's
 * pace. Saving an empty text removes that conversation's draft on the next
 * write. `flush` writes pending drafts at once (the app went to the
 * background), `clear` removes one draft now, `eraseAccount` removes every
 * draft of one account. One change at a time, so a save cannot overwrite a
 * newer one that landed while storage was being read.
 */
export function createMessageDraftStore(
    storage: KeyValueStorage,
    options: MessageDraftStoreOptions = {}
) {
    const debounceMs = options.debounceMs ?? 400
    const timers = options.timers ?? defaultTimers
    const cache = new Map<string, Record<string, string>>()
    const pending = new Map<string, unknown>()
    let turn: Promise<unknown> = Promise.resolve()
    const next = <T>(work: () => Promise<T>): Promise<T> => {
        const done = turn.then(work, work)
        turn = done.catch(() => undefined)
        return done
    }

    async function ensure(account: string): Promise<Record<string, string>> {
        let map = cache.get(account)
        if (map === undefined) {
            map = parseMap(await storage.getItem(keyFor(account)).catch(() => null))
            cache.set(account, map)
        }
        return map
    }

    async function write(account: string): Promise<void> {
        const map = cache.get(account) ?? {}
        if (Object.keys(map).length === 0) await storage.removeItem(keyFor(account))
        else await storage.setItem(keyFor(account), JSON.stringify(map))
    }

    function cancel(account: string): void {
        const handle = pending.get(account)
        if (handle !== undefined) {
            timers.clearTimeout(handle)
            pending.delete(account)
        }
    }

    function schedule(account: string): void {
        cancel(account)
        pending.set(
            account,
            timers.setTimeout(() => {
                pending.delete(account)
                void next(() => write(account)).catch(() => undefined)
            }, debounceMs)
        )
    }

    return {
        load: (scope: MessageDraftScope): Promise<string | null> =>
            next(async () => (await ensure(scope.account))[scope.conversation] ?? null),
        saveDebounced(scope: MessageDraftScope, text: string): void {
            void next(async () => {
                const map = await ensure(scope.account)
                if (text === '') delete map[scope.conversation]
                else map[scope.conversation] = text
                schedule(scope.account)
            }).catch(() => undefined)
        },
        async flush(): Promise<void> {
            // Let queued saves schedule their writes first, or a flush that
            // follows a save at once would find nothing pending to write.
            await next(async () => undefined)
            const accounts = [...pending.keys()]
            for (const account of accounts) cancel(account)
            if (accounts.length === 0) return
            await next(async () => {
                for (const account of accounts) await write(account).catch(() => undefined)
            })
        },
        clear: (scope: MessageDraftScope): Promise<void> =>
            next(async () => {
                const map = await ensure(scope.account)
                delete map[scope.conversation]
                cancel(scope.account)
                await write(scope.account)
            }),
        eraseAccount: (account: string): Promise<void> =>
            next(async () => {
                cancel(account)
                cache.delete(account)
                await storage.removeItem(keyFor(account)).catch(() => undefined)
            }),
    }
}

export type MessageDraftStore = ReturnType<typeof createMessageDraftStore>
