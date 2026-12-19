import { describe, expect, it } from 'bun:test'

import {
    sheetDismissDistance,
    sheetDismissVelocity,
    sheetDragOffset,
    sheetOpenOffset,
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

describe('sheetOpenOffset', () => {
    // A window 800 tall, a sheet 500 tall: its top edge rests at 300.
    const restTop = 300
    const windowHeight = 800
    const sheetHeight = 500

    it('starts fully below the screen without an origin', () => {
        expect(sheetOpenOffset(null, restTop, windowHeight, sheetHeight)).toBe(sheetHeight + 48)
        expect(sheetOpenOffset(undefined, restTop, windowHeight, sheetHeight)).toBe(
            sheetHeight + 48
        )
    })

    it('starts at the summoning card top edge, above rest', () => {
        // Card top at 120: the sheet starts 180 higher than rest.
        expect(sheetOpenOffset(120, restTop, windowHeight, sheetHeight)).toBe(-180)
    })

    it('starts at the summoning card top edge, below rest', () => {
        // Card top at 620: the sheet starts 320 lower than rest.
        expect(sheetOpenOffset(620, restTop, windowHeight, sheetHeight)).toBe(320)
    })

    it('clamps the origin to the screen', () => {
        // A card scrolled past the top edge never starts the sheet off-screen.
        expect(sheetOpenOffset(-40, restTop, windowHeight, sheetHeight)).toBe(-restTop)
        // A card at the very bottom never starts the top edge past the window.
        expect(sheetOpenOffset(900, restTop, windowHeight, sheetHeight)).toBe(
            windowHeight - restTop
        )
    })

    it('starts at rest when the card top edge is the rest top', () => {
        expect(sheetOpenOffset(restTop, restTop, windowHeight, sheetHeight)).toBe(0)
    })
})
