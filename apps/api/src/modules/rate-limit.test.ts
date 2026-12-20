import { describe, expect, it } from 'bun:test'

import { FixedWindowRateLimiter } from './rate-limit'

function windowCount(limiter: FixedWindowRateLimiter): number {
    return (limiter as unknown as { windows: Map<string, unknown> }).windows.size
}

describe('FixedWindowRateLimiter eviction', () => {
    it('evicts expired windows once the map grows past the threshold', () => {
        const limiter = new FixedWindowRateLimiter(3, 1_000)
        for (let index = 0; index < 1_100; index += 1) {
            expect(limiter.allow(`ip-${index}`, 0)).toBe(true)
        }
        expect(windowCount(limiter)).toBeGreaterThan(1_024)

        // A fresh key after every window expired prunes the stale entries.
        expect(limiter.allow('ip-fresh', 2_000)).toBe(true)
        expect(windowCount(limiter)).toBeLessThanOrEqual(1_024)
        expect(windowCount(limiter)).toBe(1)
    })

    it('caps fresh entries inside one window so key rotation cannot grow it without bound', () => {
        const limiter = new FixedWindowRateLimiter(3, 60_000)
        for (let index = 0; index < 5_000; index += 1) {
            limiter.allow(`ip-${index}`, 0)
        }
        expect(windowCount(limiter)).toBeLessThanOrEqual(4_096)
    })

    it('still enforces the limit for keys that survive eviction', () => {
        const limiter = new FixedWindowRateLimiter(2, 1_000)
        expect(limiter.allow('ip-a', 0)).toBe(true)
        expect(limiter.allow('ip-a', 0)).toBe(true)
        expect(limiter.allow('ip-a', 0)).toBe(false)
        expect(limiter.allow('ip-a', 1_000)).toBe(true)
    })
})
