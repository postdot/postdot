import { describe, expect, it } from 'bun:test'

import {
    boxCenter,
    handlesForLayerKind,
    normalizeDegrees,
    pointerAngleDeg,
    resizeCursor,
    resizePlacedBox,
    rotatePlacedBox,
    rotationCursor,
    rotationForPointer,
    SELECTION_SCREEN_PX,
    selectionOverlayGeometry,
    snapRotationDegrees,
    type PlacedBox,
} from './meme-canvas-transform'

const box: PlacedBox = { x: 100, y: 80, width: 200, height: 120, rotation: 0 }

function cursorAngle(cursor: string): number {
    const match = decodeURIComponent(cursor).match(/rotate\((-?\d+) 12 12\)/u)
    if (!match?.[1]) throw new Error('cursor has no rotation')
    return Number(match[1])
}

describe('rotation normalization and snapping', () => {
    it('normalizes to (-180, 180] and collapses negative angles', () => {
        expect(normalizeDegrees(190)).toBe(-170)
        expect(normalizeDegrees(-180)).toBe(180)
        expect(normalizeDegrees(540)).toBe(180)
        expect(normalizeDegrees(-0)).toBe(0)
    })

    it('snaps rotation to 15 degree steps only when asked', () => {
        expect(snapRotationDegrees(44)).toBe(45)
        expect(snapRotationDegrees(52)).toBe(45)
        expect(snapRotationDegrees(53)).toBe(60)
        const center = { x: 0, y: 0 }
        const pointer = { x: Math.cos(0.6), y: Math.sin(0.6) }
        const free = rotationForPointer(center, pointer, 0, 0, false)
        const snapped = rotationForPointer(center, pointer, 0, 0, true)
        expect(free).toBeCloseTo(34.38, 1)
        expect(snapped).toBe(30)
    })

    it('takes the short way across the 180 degree seam', () => {
        const center = { x: 200, y: 200 }
        const startAngle = pointerAngleDeg(center, {
            x: 200 + Math.cos(2.967),
            y: 200 + Math.sin(2.967),
        })
        const pointer = { x: 200 + Math.cos(-2.967), y: 200 + Math.sin(-2.967) }
        const rotation = rotationForPointer(center, pointer, startAngle, 170, false)
        expect(rotation).toBeCloseTo(-170, 0)
    })
})

describe('centered rotation', () => {
    it('keeps the box center fixed while rotating a tilted box', () => {
        const tilted: PlacedBox = { x: 40, y: 30, width: 200, height: 120, rotation: 25 }
        const before = boxCenter(tilted)
        const rotated = rotatePlacedBox(tilted, -70)
        const after = boxCenter(rotated)
        expect(after.x).toBeCloseTo(before.x, 6)
        expect(after.y).toBeCloseTo(before.y, 6)
        expect(rotated.rotation).toBe(-70)
        expect(rotated.width).toBe(200)
        expect(rotated.height).toBe(120)
    })

    it('turns an axis-aligned box around its middle', () => {
        const rotated = rotatePlacedBox(box, 90)
        expect(boxCenter(rotated)).toEqual(boxCenter(box))
        expect(rotated.x).toBeCloseTo(260, 6)
        expect(rotated.y).toBeCloseTo(40, 6)
    })
})

describe('selection overlay geometry', () => {
    it('keeps screen sizes constant across zoom levels', () => {
        const near = selectionOverlayGeometry(box, 2, 'shape')
        const far = selectionOverlayGeometry(box, 0.25, 'shape')
        expect(near.borderStrokeWidth * 2).toBeCloseTo(far.borderStrokeWidth * 0.25, 6)
        const nearHit = near.resize[0]?.hit.width ?? 0
        const farHit = far.resize[0]?.hit.width ?? 0
        expect(nearHit * 2).toBeCloseTo(SELECTION_SCREEN_PX.resizeHit, 6)
        expect(farHit * 0.25).toBeCloseTo(SELECTION_SCREEN_PX.resizeHit, 6)
        const nearZone = near.rotate[0]?.hit.width ?? 0
        expect(nearZone * 2).toBeCloseTo(SELECTION_SCREEN_PX.rotateHit, 6)
    })

    it('draws resize handles fully inside the box', () => {
        const geometry = selectionOverlayGeometry(box, 0.5, 'text')
        expect(geometry.resize).toHaveLength(8)
        for (const handle of geometry.resize) {
            expect(handle.visual.x).toBeGreaterThanOrEqual(0)
            expect(handle.visual.y).toBeGreaterThanOrEqual(0)
            expect(handle.visual.x + handle.visual.width).toBeLessThanOrEqual(box.width)
            expect(handle.visual.y + handle.visual.height).toBeLessThanOrEqual(box.height)
            expect(handle.hit.width).toBeGreaterThan(handle.visual.width)
        }
    })

    it('places rotation hits just outside the four corners', () => {
        const geometry = selectionOverlayGeometry(box, 1, 'shape')
        const gap = SELECTION_SCREEN_PX.rotateGap
        const byCorner = new Map(geometry.rotate.map(zone => [zone.corner, zone.hit]))
        const topLeft = byCorner.get('top-left')!
        const topRight = byCorner.get('top-right')!
        const bottomRight = byCorner.get('bottom-right')!
        const bottomLeft = byCorner.get('bottom-left')!
        expect(topLeft.x + topLeft.width).toBeCloseTo(-gap, 6)
        expect(topLeft.y + topLeft.height).toBeCloseTo(-gap, 6)
        expect(topRight.x).toBeCloseTo(box.width + gap, 6)
        expect(topRight.y + topRight.height).toBeCloseTo(-gap, 6)
        expect(bottomRight.x).toBeCloseTo(box.width + gap, 6)
        expect(bottomRight.y).toBeCloseTo(box.height + gap, 6)
        expect(bottomLeft.x + bottomLeft.width).toBeCloseTo(-gap, 6)
        expect(bottomLeft.y).toBeCloseTo(box.height + gap, 6)
    })

    it('gives images corner handles only, text and shapes every handle', () => {
        expect(handlesForLayerKind('image')).toEqual([
            'top-left',
            'top-right',
            'bottom-right',
            'bottom-left',
        ])
        expect(handlesForLayerKind('text')).toHaveLength(8)
        expect(handlesForLayerKind('shape')).toHaveLength(8)
        expect(selectionOverlayGeometry(box, 1, 'image').resize).toHaveLength(4)
    })
})

describe('rotated resizing', () => {
    it('grows width from the right handle without moving the origin', () => {
        const resized = resizePlacedBox(box, 'right', { x: 100 + 320, y: 80 + 60 })
        expect(resized).toEqual({ x: 100, y: 80, width: 320, height: 120, rotation: 0 })
    })

    it('keeps the right edge fixed when dragging the left handle', () => {
        const resized = resizePlacedBox(box, 'left', { x: 60, y: 140 })
        expect(resized.x).toBe(60)
        expect(resized.width).toBe(240)
        expect(resized.x + resized.width).toBe(300)
    })

    it('resizes along the rotated axes of a 90 degree box', () => {
        const sideways: PlacedBox = { x: 0, y: 0, width: 100, height: 50, rotation: 90 }
        const wider = resizePlacedBox(sideways, 'right', { x: -25, y: 150 })
        expect(wider.width).toBeCloseTo(150, 6)
        expect(wider.height).toBeCloseTo(50, 6)
        expect(wider.x).toBeCloseTo(0, 6)
        expect(wider.y).toBeCloseTo(0, 6)
        const grown = resizePlacedBox(sideways, 'left', { x: -25, y: -50 })
        expect(grown.width).toBeCloseTo(150, 6)
        expect(grown.x).toBeCloseTo(0, 6)
        expect(grown.y).toBeCloseTo(-50, 6)
    })

    it('preserves the aspect ratio with keepRatio and keeps the fixed corner', () => {
        const resized = resizePlacedBox(
            box,
            'bottom-right',
            { x: 420, y: 260 },
            { keepRatio: true }
        )
        expect(resized.x).toBeCloseTo(box.x, 6)
        expect(resized.y).toBeCloseTo(box.y, 6)
        expect(resized.width / resized.height).toBeCloseTo(box.width / box.height, 6)
        expect(resized.width).toBeGreaterThan(box.width)
    })

    it('clamps to minimum and maximum sizes', () => {
        const shrunk = resizePlacedBox(
            box,
            'bottom-right',
            { x: 105, y: 88 },
            { minWidth: 20, minHeight: 12 }
        )
        expect(shrunk.width).toBe(20)
        expect(shrunk.height).toBe(12)
        const capped = resizePlacedBox(
            box,
            'bottom-right',
            { x: 900, y: 900 },
            { maxWidth: 300, maxHeight: 90 }
        )
        expect(capped.width).toBe(300)
        expect(capped.height).toBe(90)
    })
})

describe('oriented cursors', () => {
    it('orients the rotation cursor per corner and with the layer rotation', () => {
        expect(cursorAngle(rotationCursor('top-left', 0))).toBe(-45)
        expect(cursorAngle(rotationCursor('top-right', 0))).toBe(45)
        expect(cursorAngle(rotationCursor('bottom-right', 0))).toBe(135)
        expect(cursorAngle(rotationCursor('bottom-left', 0))).toBe(-135)
        expect(cursorAngle(rotationCursor('top-left', 30))).toBe(-15)
        const cursors = new Set([
            rotationCursor('top-left', 10),
            rotationCursor('top-right', 10),
            rotationCursor('bottom-right', 10),
            rotationCursor('bottom-left', 10),
        ])
        expect(cursors.size).toBe(4)
        expect(rotationCursor('top-left', 0)).toContain('url("data:image/svg+xml,')
    })

    it('aligns the resize cursor with the handle axis', () => {
        expect(cursorAngle(resizeCursor('right', 0))).toBe(0)
        expect(cursorAngle(resizeCursor('top', 0))).toBe(90)
        expect(cursorAngle(resizeCursor('top-left', 0))).toBe(-135)
        expect(cursorAngle(resizeCursor('right', 90))).toBe(90)
    })
})
