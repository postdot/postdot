import { describe, expect, test } from 'bun:test'

import { channelChipEnterDelay, channelChipMotion } from './publication-target-list'

/** Every key whose name starts with scale, at any depth of the contract. */
function scaleKeys(value: unknown): string[] {
    if (value === null || typeof value !== 'object') return []
    return Object.entries(value).flatMap(([key, nested]) => [
        ...(key.startsWith('scale') ? [key] : []),
        ...scaleKeys(nested),
    ])
}

describe('channelChipMotion', () => {
    test('a chip arrives from the right edge and leaves back toward it, on spring crisp', () => {
        const motion = channelChipMotion(false, 0.06)
        expect(motion.initial).toEqual({ opacity: 0, x: 24 })
        expect(motion.animate).toEqual({ opacity: 1, x: 0 })
        expect(motion.exit.x).toBe(24)
        expect(motion.exit.transition.duration).toBe(0.15)
        expect(motion.transition).toMatchObject({
            type: 'spring',
            stiffness: 500,
            damping: 40,
            mass: 1,
            delay: 0.06,
        })
        const transition = motion.transition
        if (!('layout' in transition)) throw new Error('expected the spring transition')
        expect(transition.layout).toMatchObject({ stiffness: 500, damping: 40 })
        expect(scaleKeys(motion)).toEqual([])
    })

    test('reduced motion collapses to an instant swap with no travel', () => {
        const motion = channelChipMotion(true, 0.06)
        expect(motion.initial).toBe(false)
        expect(motion.exit.x).toBe(0)
        expect(motion.exit.transition.duration).toBe(0.01)
        expect(motion.transition).toEqual({ duration: 0.01 })
        expect(scaleKeys(motion)).toEqual([])
    })
})

describe('channelChipEnterDelay', () => {
    test('a single add keeps delay 0 and a bulk set fans out in order, capped', () => {
        expect(channelChipEnterDelay(0, false)).toBe(0)
        expect(channelChipEnterDelay(1, false)).toBeCloseTo(0.03)
        expect(channelChipEnterDelay(3, false)).toBeCloseTo(0.09)
        expect(channelChipEnterDelay(7, false)).toBeCloseTo(0.21)
        expect(channelChipEnterDelay(20, false)).toBeCloseTo(0.21)
    })

    test('reduced motion staggers nothing', () => {
        expect(channelChipEnterDelay(0, true)).toBe(0)
        expect(channelChipEnterDelay(5, true)).toBe(0)
    })
})
