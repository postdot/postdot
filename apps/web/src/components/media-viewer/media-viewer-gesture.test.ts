import { describe, expect, test } from 'bun:test'

import {
    gestureVelocity,
    lockGestureAxis,
    peekScale,
    remainingSlideDurationMs,
    resolveHorizontalSwipe,
    resolveVerticalDismiss,
    rubberBandOffset,
    settleDurationMs,
    verticalDismissScale,
} from './media-viewer-gesture'

const stage = { stageWidth: 1000, stageHeight: 800, hasNext: true, hasPrevious: true }

describe('axis lock', () => {
    test('travel below the slop has no axis yet', () => {
        expect(lockGestureAxis(4, 3)).toBeNull()
        expect(lockGestureAxis(-7, 0)).toBeNull()
    })

    test('the larger travel wins once the slop is passed', () => {
        expect(lockGestureAxis(-30, 10)).toBe('horizontal')
        expect(lockGestureAxis(10, -40)).toBe('vertical')
        expect(lockGestureAxis(20, 20)).toBe('horizontal')
    })
})

describe('velocity', () => {
    test('reads the trailing window, so a pause before lifting keeps approach speed', () => {
        const samples = [
            { x: 0, y: 0, t: 0 },
            { x: -100, y: 0, t: 100 },
            { x: -260, y: 0, t: 200 },
            // Pointer rests for 300 ms: the window holds only the rest.
            { x: -260, y: 0, t: 500 },
        ]
        expect(gestureVelocity(samples, 'horizontal')).toBe(0)
    })

    test('a steady approach reports pixels per second', () => {
        const samples = [
            { x: 0, y: 0, t: 0 },
            { x: -100, y: 0, t: 100 },
            { x: -200, y: 0, t: 200 },
        ]
        expect(gestureVelocity(samples, 'horizontal')).toBe(-1000)
    })

    test('fewer than two samples or a zero span has no velocity', () => {
        expect(gestureVelocity([], 'vertical')).toBe(0)
        expect(gestureVelocity([{ x: 5, y: 5, t: 10 }], 'vertical')).toBe(0)
        expect(
            gestureVelocity(
                [
                    { x: 0, y: 0, t: 10 },
                    { x: 50, y: 0, t: 10 },
                ],
                'horizontal'
            )
        ).toBe(0)
    })
})

describe('rubber banding', () => {
    test('resists, keeps the sign, stays monotonic and bounded', () => {
        expect(rubberBandOffset(0, 1000)).toBe(0)
        const small = rubberBandOffset(50, 1000)
        const medium = rubberBandOffset(200, 1000)
        const large = rubberBandOffset(2000, 1000)
        expect(small).toBeGreaterThan(0)
        expect(small).toBeLessThan(50)
        expect(medium).toBeGreaterThan(small)
        expect(large).toBeGreaterThan(medium)
        expect(large).toBeLessThan(1000)
        expect(rubberBandOffset(-200, 1000)).toBe(-medium)
    })
})

describe('horizontal swipe resolution', () => {
    test('a drag past a fifth of the stage moves to the next image', () => {
        expect(resolveHorizontalSwipe({ ...stage, offsetX: -230, velocityX: -40 })).toBe('next')
        expect(resolveHorizontalSwipe({ ...stage, offsetX: 230, velocityX: 40 })).toBe('previous')
    })

    test('a short slow drag springs back instead of navigating', () => {
        expect(resolveHorizontalSwipe({ ...stage, offsetX: -60, velocityX: -60 })).toBeNull()
        expect(resolveHorizontalSwipe({ ...stage, offsetX: -30, velocityX: -100 })).toBeNull()
    })

    test('a fast flick past the minimum distance navigates', () => {
        expect(resolveHorizontalSwipe({ ...stage, offsetX: -55, velocityX: -620 })).toBe('next')
    })

    test('the old confidence weighting still navigates a quicker drag', () => {
        // 40 px at 400 px/s is 16_000, above the previous 10_000 threshold.
        expect(resolveHorizontalSwipe({ ...stage, offsetX: -40, velocityX: -400 })).toBe('next')
    })

    test('a held-still release still navigates on distance alone', () => {
        expect(resolveHorizontalSwipe({ ...stage, offsetX: -300, velocityX: 0 })).toBe('next')
    })

    test('velocity against the travel cancels the swipe', () => {
        expect(resolveHorizontalSwipe({ ...stage, offsetX: -300, velocityX: 500 })).toBeNull()
    })

    test('the gallery ends never navigate, in either direction of travel', () => {
        expect(
            resolveHorizontalSwipe({ ...stage, hasNext: false, offsetX: -400, velocityX: -900 })
        ).toBeNull()
        expect(
            resolveHorizontalSwipe({
                ...stage,
                hasPrevious: false,
                offsetX: 400,
                velocityX: 900,
            })
        ).toBeNull()
        expect(resolveHorizontalSwipe({ ...stage, offsetX: 0, velocityX: 0 })).toBeNull()
    })
})

describe('vertical dismiss', () => {
    test('a long downward drag dismisses', () => {
        expect(resolveVerticalDismiss({ offsetY: 200, velocityY: 0, stageHeight: 800 })).toBe(true)
    })

    test('a short downward flick dismisses', () => {
        expect(resolveVerticalDismiss({ offsetY: 70, velocityY: 800, stageHeight: 800 })).toBe(true)
    })

    test('a short slow drag and any upward drag spring back', () => {
        expect(resolveVerticalDismiss({ offsetY: 60, velocityY: 60, stageHeight: 800 })).toBe(false)
        expect(resolveVerticalDismiss({ offsetY: -200, velocityY: -900, stageHeight: 800 })).toBe(
            false
        )
    })
})

describe('release timing and scales', () => {
    test('finishing a slide from halfway takes less time than starting one', () => {
        expect(remainingSlideDurationMs(0)).toBe(280)
        expect(remainingSlideDurationMs(0.5)).toBe(140)
        expect(remainingSlideDurationMs(1)).toBe(120)
    })

    test('springing back stays between the fast token and the full slide', () => {
        expect(settleDurationMs(0)).toBe(120)
        expect(settleDurationMs(1)).toBe(280)
        expect(settleDurationMs(0.5)).toBe(200)
    })

    test('the dismissing image recedes and the peek settles to full size', () => {
        expect(verticalDismissScale(0, 800)).toBe(1)
        expect(verticalDismissScale(-100, 800)).toBe(1)
        expect(verticalDismissScale(800, 800)).toBeCloseTo(0.94)
        expect(peekScale(0, 1000)).toBe(0.96)
        expect(peekScale(1000, 1000)).toBe(1)
        expect(peekScale(-5000, 1000)).toBe(1)
    })
})
