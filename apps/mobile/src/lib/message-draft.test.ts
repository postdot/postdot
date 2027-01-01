import { expect, test } from 'bun:test'

import {
    createMessageDraftStore,
    type MessageDraftScope,
    type MessageDraftStore,
} from './message-draft'
import type { KeyValueStorage } from './storage'

function fakeStorage() {
    const values = new Map<string, string>()
    const storage: KeyValueStorage = {
        getItem: async key => values.get(key) ?? null,
        setItem: async (key, value) => void values.set(key, value),
        removeItem: async key => void values.delete(key),
    }
    return { storage, values }
}

/** Manual timers: callbacks run only when the test advances the clock. */
function fakeTimers() {
    let now = 0
    let nextId = 1
    const scheduled = new Map<number, { readonly run: () => void; readonly at: number }>()
    const timers = {
        setTimeout: (run: () => void, delayMs: number) => {
            const id = nextId++
            scheduled.set(id, { run, at: now + delayMs })
            return id
        },
        clearTimeout: (handle: unknown) => void scheduled.delete(handle as number),
    }
    async function advance(ms: number) {
        now += ms
        for (const [id, timer] of [...scheduled].sort((a, b) => a[1].at - b[1].at)) {
            if (timer.at > now) continue
            scheduled.delete(id)
            timer.run()
        }
        // Let the queued writes settle.
        await Promise.resolve()
        await Promise.resolve()
    }
    return { timers, advance, pendingCount: () => scheduled.size }
}

const scope: MessageDraftScope = {
    account: 'https://x.test ana@example.test',
    conversation: 'bot:jo',
}

test('words typed and not sent come back after the app was closed', async () => {
    const { storage } = fakeStorage()
    const before = createMessageDraftStore(storage)
    before.saveDebounced(scope, 'half a thought')
    await before.flush()

    const reopened = createMessageDraftStore(storage)
    expect(await reopened.load(scope)).toBe('half a thought')
})

test('writes wait for the debounce, at the composer pace', async () => {
    const { storage, values } = fakeStorage()
    const clock = fakeTimers()
    const store = createMessageDraftStore(storage, { debounceMs: 400, timers: clock.timers })
    store.saveDebounced(scope, 'typed')
    await Promise.resolve()
    // In hand at once (the next screen may reopen before the write lands)...
    expect(await store.load(scope)).toBe('typed')
    // ...but nothing is stored until the debounce runs.
    expect(values.size).toBe(0)
    await clock.advance(399)
    expect(values.size).toBe(0)
    await clock.advance(1)
    expect(values.size).toBe(1)
})

test('emptying the field removes the draft, sending removes it at once', async () => {
    const { storage } = fakeStorage()
    const store = createMessageDraftStore(storage, { debounceMs: 400 })
    store.saveDebounced(scope, 'typed')
    await store.flush()
    await store.clear(scope)
    expect(await store.load(scope)).toBeNull()

    store.saveDebounced(scope, 'again')
    await store.flush()
    store.saveDebounced(scope, '')
    await store.flush()
    expect(await store.load(scope)).toBeNull()
})

test('one draft per conversation and account', async () => {
    const { storage } = fakeStorage()
    const store = createMessageDraftStore(storage)
    const other: MessageDraftScope = { ...scope, conversation: 'bot:kim' }
    const someoneElse: MessageDraftScope = { ...scope, account: 'https://x.test zoe@example.test' }
    store.saveDebounced(scope, 'for jo')
    store.saveDebounced(other, 'for kim')
    store.saveDebounced(someoneElse, 'for zoe')
    await store.flush()
    expect(await store.load(scope)).toBe('for jo')
    expect(await store.load(other)).toBe('for kim')
    expect(await store.load(someoneElse)).toBe('for zoe')
})

test('sign-out erases one account and leaves the other standing', async () => {
    const { storage } = fakeStorage()
    const store = createMessageDraftStore(storage)
    const someoneElse: MessageDraftScope = { ...scope, account: 'https://x.test zoe@example.test' }
    store.saveDebounced(scope, 'mine')
    store.saveDebounced(someoneElse, 'hers')
    await store.flush()
    await store.eraseAccount(scope.account)
    expect(await store.load(scope)).toBeNull()
    expect(await store.load(someoneElse)).toBe('hers')
    // A calendar-clear after sign-out does not bring the words back.
    const reopened = createMessageDraftStore(storage)
    expect(await reopened.load(scope)).toBeNull()
})

test('a corrupt stored value reads as no draft', async () => {
    const { storage, values } = fakeStorage()
    values.set('postdot.message-drafts.v1:https%3A%2F%2Fx.test%20ana%40example.test', 'not json')
    const store: MessageDraftStore = createMessageDraftStore(storage)
    expect(await store.load(scope)).toBeNull()
})
