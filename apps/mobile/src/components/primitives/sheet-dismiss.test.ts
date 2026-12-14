import { describe, expect, it } from 'bun:test'

import {
    sheetDismissDistance,
    sheetDismissVelocity,
    sheetDragOffset,
    shouldDismissSheet,
} from './sheet-dismiss'

describe('shouldDismissSheet', () => {
    it('dismisses past the distance threshold at any velocity', () => {
        expect(shouldDismissSheet(sheetDismissDistance + 1, 0)).toBe(true)
        expect(shouldDismissSheet(400, -200)).toBe(true)
    })

    it('dismisses on a downward flick from a short drag', () => {
        expect(shouldDismissSheet(40, sheetDismissVelocity + 1)).toBe(true)
    })

    it('keeps the sheet for small slow drags and upward flicks', () => {
        expect(shouldDismissSheet(40, 120)).toBe(false)
        expect(shouldDismissSheet(0, 0)).toBe(false)
        expect(shouldDismissSheet(-30, sheetDismissVelocity + 400)).toBe(false)
    })

    it('does not dismiss on velocity alone without downward travel', () => {
        expect(shouldDismissSheet(0, sheetDismissVelocity + 400)).toBe(false)
    })
})

describe('sheetDragOffset', () => {
    it('passes downward drags through unchanged', () => {
        expect(sheetDragOffset(0)).toBe(0)
        expect(sheetDragOffset(180)).toBe(180)
    })

    it('resists upward drags instead of a hard stop', () => {
        expect(sheetDragOffset(-100)).toBeCloseTo(-35)
        expect(sheetDragOffset(-280)).toBeCloseTo(-98)
    })
})
