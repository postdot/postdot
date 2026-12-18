import { describe, expect, test } from 'bun:test'

import { resolveSheetDismiss } from './sheet-gesture'

describe('sheet dismiss resolution', () => {
    test('a drag past 100px toward the edge dismisses', () => {
        expect(resolveSheetDismiss({ offset: 120, velocity: 0 })).toBe(true)
        expect(resolveSheetDismiss({ offset: 100, velocity: 0 })).toBe(true)
    })

    test('a short slow drag springs back', () => {
        expect(resolveSheetDismiss({ offset: 60, velocity: 0 })).toBe(false)
        expect(resolveSheetDismiss({ offset: 99, velocity: 100 })).toBe(false)
    })

    test('a flick past the minimum distance at speed dismisses', () => {
        expect(resolveSheetDismiss({ offset: 40, velocity: 600 })).toBe(true)
        expect(resolveSheetDismiss({ offset: 24, velocity: 500 })).toBe(true)
    })

    test('a flick below the minimum distance never dismisses', () => {
        expect(resolveSheetDismiss({ offset: 20, velocity: 900 })).toBe(false)
    })

    test('dragging away from the edge never dismisses', () => {
        expect(resolveSheetDismiss({ offset: -150, velocity: -800 })).toBe(false)
        expect(resolveSheetDismiss({ offset: 0, velocity: 0 })).toBe(false)
    })

    test('velocity against the travel does not dismiss', () => {
        expect(resolveSheetDismiss({ offset: 60, velocity: -700 })).toBe(false)
    })
})
