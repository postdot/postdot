import { expect, test } from 'bun:test'

import {
    createBrowserInputQueue,
    formatLeaseTimeoutMinutes,
    formatOriginDisplay,
    getBrowserTabClientId,
    getStoredLeaseToken,
    setStoredLeaseToken,
} from '@/lib/assistant-browser-queue'

import { browserFrameRefetchInterval } from './assistant-browser'

test('stops screenshot polling after an error instead of hammering a dead profile', () => {
    expect(browserFrameRefetchInterval('error')).toBe(false)
    expect(browserFrameRefetchInterval('success')).toBe(1000)
    expect(browserFrameRefetchInterval('pending')).toBe(1000)
})

test('delivers rapid Studio takeover inputs in strict FIFO order even when earlier requests finish slower', async () => {
    const started: string[] = []
    const completed: string[] = []
    const firstGate = Promise.withResolvers<void>()
    const secondGate = Promise.withResolvers<void>()

    const queue = createBrowserInputQueue<string>(async item => {
        started.push(item)
        if (item === 'key-1') await firstGate.promise
        if (item === 'key-2') await secondGate.promise
        completed.push(item)
    })

    const p1 = queue.enqueue('key-1')
    const p2 = queue.enqueue('key-2')
    const p3 = queue.enqueue('key-3')

    // Only the first item starts before it finishes; subsequent inputs wait in FIFO order.
    expect(started).toEqual(['key-1'])
    expect(queue.pendingCount()).toBe(3)

    firstGate.resolve()
    await p1
    expect(started).toEqual(['key-1', 'key-2'])
    expect(completed).toEqual(['key-1'])

    secondGate.resolve()
    await Promise.all([p2, p3])
    expect(started).toEqual(['key-1', 'key-2', 'key-3'])
    expect(completed).toEqual(['key-1', 'key-2', 'key-3'])
    expect(queue.pendingCount()).toBe(0)
})

test('clears pending unstarted inputs when control is released', async () => {
    const executed: string[] = []
    const gate = Promise.withResolvers<void>()

    const queue = createBrowserInputQueue<string>(async item => {
        executed.push(item)
        if (item === 'first') await gate.promise
    })

    const first = queue.enqueue('first')
    const second = queue.enqueue('second')
    const third = queue.enqueue('third')

    queue.clear()
    gate.resolve()
    await Promise.all([first, second, third])

    expect(executed).toEqual(['first'])
    expect(queue.pendingCount()).toBe(0)
})

test('classifies authoritative origins and security states from sidecar frames', () => {
    expect(
        formatOriginDisplay({
            origin: 'https://blog.example',
            security: 'https',
            url: 'https://blog.example/admin',
        })
    ).toEqual({ origin: 'https://blog.example', security: 'https' })

    expect(
        formatOriginDisplay({
            origin: 'http://legacy.example:8080',
            security: 'http',
            url: 'http://legacy.example:8080/login',
        })
    ).toEqual({ origin: 'http://legacy.example:8080', security: 'http' })

    expect(formatOriginDisplay({ url: 'about:blank' })).toEqual({
        origin: 'about:blank',
        security: 'other',
    })
    expect(formatOriginDisplay(undefined)).toEqual({
        origin: 'about:blank',
        security: 'other',
    })
    expect(formatLeaseTimeoutMinutes(600_000)).toBe(10)
    expect(formatLeaseTimeoutMinutes(undefined)).toBe(10)
})

test('assigns distinct persistent client IDs and lease tokens per tab storage', () => {
    const createMemoryStorage = () => {
        const data = new Map<string, string>()
        return {
            getItem: (key: string) => data.get(key) ?? null,
            setItem: (key: string, value: string) => {
                data.set(key, value)
            },
            removeItem: (key: string) => {
                data.delete(key)
            },
        }
    }

    const tabA = createMemoryStorage()
    const tabB = createMemoryStorage()

    const clientA1 = getBrowserTabClientId(tabA)
    const clientA2 = getBrowserTabClientId(tabA)
    const clientB = getBrowserTabClientId(tabB)

    expect(clientA1).toBe(clientA2)
    expect(clientA1).not.toBe(clientB)

    const token = 'a'.repeat(48)
    setStoredLeaseToken('default', token, tabA)
    expect(getStoredLeaseToken('default', tabA)).toBe(token)
    expect(getStoredLeaseToken('default', tabB)).toBeUndefined()

    setStoredLeaseToken('default', undefined, tabA)
    expect(getStoredLeaseToken('default', tabA)).toBeUndefined()
})
