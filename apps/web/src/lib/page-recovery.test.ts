import { expect, test } from 'bun:test'

import { claimAutomaticReload, isInterruptedLoad } from './page-recovery'

test('a page starts again by itself once, not in a loop', () => {
    const kept = new Map<string, string>()
    const storage = {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => void kept.set(key, value),
    }
    expect(claimAutomaticReload(storage, 1_000_000)).toBe(true)
    expect(claimAutomaticReload(storage, 1_002_000)).toBe(false)
    expect(claimAutomaticReload(storage, 1_061_000)).toBe(true)
})

test('only a cut connection counts as an interrupted load', () => {
    for (const message of [
        'Failed to fetch dynamically imported module: http://localhost/assets/a.js',
        'Importing a module script failed.',
        'Unable to preload CSS for /assets/a.css',
        'Failed to fetch',
        'NetworkError when attempting to fetch resource.',
    ])
        expect(isInterruptedLoad(new TypeError(message))).toBe(true)
    expect(isInterruptedLoad(new TypeError('x is not a function'))).toBe(false)
    expect(isInterruptedLoad(undefined)).toBe(false)
})
