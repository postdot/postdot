import { describe, expect, test } from 'bun:test'

import { createRoutePendingSignal } from './use-route-pending'

function createFakeClock() {
    let currentMs = 0
    let nextId = 0
    const timers = new Map<number, { atMs: number; run: () => void }>()

    function advance(byMs: number) {
        const targetMs = currentMs + byMs
        for (;;) {
            const due = [...timers.entries()]
                .filter(([, timer]) => timer.atMs <= targetMs)
                .sort((a, b) => a[1].atMs - b[1].atMs || a[0] - b[0])
            const next = due[0]
            if (next === undefined) break
            const [id, timer] = next
            if (!timers.delete(id)) continue
            currentMs = timer.atMs
            timer.run()
        }
        currentMs = targetMs
    }

    return {
        now: () => currentMs,
        advance,
        setTimeout: (run: () => void, delayMs: number) => {
            const id = ++nextId
            timers.set(id, { atMs: currentMs + delayMs, run })
            return id
        },
        clearTimeout: (handle: unknown) => {
            timers.delete(handle as number)
        },
    }
}

function createSignal() {
    const clock = createFakeClock()
    const signal = createRoutePendingSignal({
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
    })
    return { clock, signal }
}

describe('route pending signal', () => {
    test('a fast navigation never shows the signal', () => {
        const { clock, signal } = createSignal()

        signal.start()
        clock.advance(200)
        signal.stop()
        clock.advance(1_000)

        expect(signal.visible()).toBe(false)
    })

    test('the signal appears only after the delay', () => {
        const { clock, signal } = createSignal()

        signal.start()
        clock.advance(299)
        expect(signal.visible()).toBe(false)

        clock.advance(1)
        expect(signal.visible()).toBe(true)
    })

    test('once shown, the signal stays for the minimum display time', () => {
        const { clock, signal } = createSignal()

        signal.start()
        clock.advance(400)
        expect(signal.visible()).toBe(true)

        signal.stop()
        clock.advance(199)
        expect(signal.visible()).toBe(true)

        clock.advance(1)
        expect(signal.visible()).toBe(false)
    })

    test('a long navigation hides the signal as soon as it commits', () => {
        const { clock, signal } = createSignal()

        signal.start()
        clock.advance(5_000)
        expect(signal.visible()).toBe(true)

        signal.stop()

        expect(signal.visible()).toBe(false)
    })

    test('a new navigation during the minimum display time keeps the signal up', () => {
        const { clock, signal } = createSignal()

        signal.start()
        clock.advance(300)
        signal.stop()
        clock.advance(100)

        signal.start()
        clock.advance(500)
        expect(signal.visible()).toBe(true)

        signal.stop()
        expect(signal.visible()).toBe(false)
    })

    test('subscribers are notified when the signal shows and hides', () => {
        const { clock, signal } = createSignal()
        const seen: boolean[] = []
        const unsubscribe = signal.subscribe(() => {
            seen.push(signal.visible())
        })

        signal.start()
        clock.advance(300)
        signal.stop()
        clock.advance(300)
        unsubscribe()

        signal.start()
        clock.advance(300)

        expect(seen).toEqual([true, false])
    })
})
