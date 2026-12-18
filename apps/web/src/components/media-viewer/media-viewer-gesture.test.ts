import { describe, expect, test } from 'bun:test'

import {
    lockGestureAxis,
    remainingSlideDurationMs,
    resolveHorizontalSwipe,
    resolveVerticalDismiss,
    thumbnailTravelTarget,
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

describe('release timing', () => {
    test('finishing a slide from halfway takes less time than starting one', () => {
        expect(remainingSlideDurationMs(0)).toBe(280)
        expect(remainingSlideDurationMs(0.5)).toBe(140)
        expect(remainingSlideDurationMs(1)).toBe(120)
    })
})

describe('thumbnail travel target', () => {
    const ids = ['a', 'b', 'c', 'd']

    test('a non-adjacent thumbnail travels to the selected asset, not the neighbour', () => {
        // From the first asset, clicking the fourth must target index 3; a
        // direction-only travel would stop at the adjacent index 1.
        expect(thumbnailTravelTarget(ids, 0, 'd')).toEqual({ index: 3, direction: 1 })
        expect(thumbnailTravelTarget(ids, 0, 'c')).toEqual({ index: 2, direction: 1 })
    })

    test('backward selection keeps the selected asset as the destination', () => {
        expect(thumbnailTravelTarget(ids, 3, 'a')).toEqual({ index: 0, direction: -1 })
        expect(thumbnailTravelTarget(ids, 2, 'a')).toEqual({ index: 0, direction: -1 })
    })

    test('the current asset and unknown ids do not travel', () => {
        expect(thumbnailTravelTarget(ids, 1, 'b')).toBeNull()
        expect(thumbnailTravelTarget(ids, 1, 'zz')).toBeNull()
    })
})
