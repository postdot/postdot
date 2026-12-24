import { describe, expect, test } from 'bun:test'

import {
    drawingOf,
    erasedBy,
    followHand,
    onDrawing,
    recolored,
    traceStroke,
    withStroke,
} from './drawing'
import { fromLocal, rotatePlacedBox } from './geometry'
import {
    createBlankDocument,
    parseDocument,
    resizePage,
    type DrawingLayer,
    type Stroke,
} from './image-document'

const line = (
    from: [number, number],
    to: [number, number],
    look: Partial<Stroke> = {}
): Stroke => ({
    tool: 'pencil',
    color: '#ff0000',
    size: 10,
    points: [...from, 1, ...to, 1],
    ...look,
})

describe('drawing by hand', () => {
    test('a hand leaves few points, in order, from where it began to where it stopped', () => {
        const hand = followHand({ tool: 'pencil', color: '#ff0000', size: 10 }, 1)
        for (let x = 0; x <= 300; x += 2) hand.add({ x, y: 40 }, null)
        expect(hand.read().points).toEqual([0, 40, 1, 300, 40, 1])
        for (let y = 42; y <= 200; y += 2) hand.add({ x: 300, y }, null)
        const { points } = hand.read()
        expect(points.slice(-3)).toEqual([300, 200, 1])
        // The corner takes a few more, not one for each move.
        expect(points.length).toBeLessThan(24)
    })

    test('a brush is thinner where the hand is fast, and follows the pressure of a pen', () => {
        const draw = (step: number, press: number | null) => {
            const hand = followHand({ tool: 'brush', color: '#000000', size: 20 }, 1)
            for (let index = 0; index <= 30; index += 1) hand.add({ x: index * step, y: 0 }, press)
            const { points } = hand.read()
            // In the middle: the ends of a stroke come to a point.
            return points[Math.floor(points.length / 6) * 3 + 2]!
        }
        expect(draw(30, null)).toBeLessThan(draw(3, null))
        expect(draw(10, 0.2)).toBeLessThan(draw(10, 0.9))
    })

    test('one more stroke makes the box grow and leaves the others where they were', () => {
        const first = drawingOf(line([100, 100], [200, 100]))
        const both = withStroke(first, line([50, 300], [60, 320]))
        expect(onDrawing(both, { x: 150, y: 100 }, 0)).toBe(true)
        expect(onDrawing(both, { x: 55, y: 310 }, 0)).toBe(true)
        expect(onDrawing(both, { x: 150, y: 250 }, 0)).toBe(false)
        expect(both.x).toBeLessThanOrEqual(45)
        expect(both.y + both.height).toBeGreaterThanOrEqual(325)
    })

    test('a stroke lands under the hand on a drawing moved, sized and turned since', () => {
        const first = drawingOf(line([100, 100], [200, 100]))
        const larger = { ...first, width: first.width * 2, height: first.height * 2 }
        const turned: DrawingLayer = { ...larger, ...rotatePlacedBox(larger, 30), x: 400, y: 250 }
        const kept = fromLocal(turned, { x: turned.width / 2, y: turned.height / 2 })
        const next = withStroke(turned, line([700, 700], [760, 740]))
        expect(onDrawing(next, { x: 730, y: 720 }, 0)).toBe(true)
        expect(onDrawing(next, kept, 0)).toBe(true)
        expect(next.rotation).toBe(30)
        // As thick on the page as it was asked, though the drawing is twice its first size.
        expect(next.strokes[1]!.size).toBe(5)
    })

    test('an eraser reaches the drawings it passes over, and nothing locked or hidden', () => {
        const drawn = drawingOf(line([0, 0], [100, 0]))
        const away = drawingOf(line([0, 500], [100, 500]))
        const locked = { ...drawingOf(line([0, 0], [100, 0])), locked: true }
        const eraser = line([50, -40], [50, 40], { tool: 'eraser' })
        expect(erasedBy([drawn, away, locked], eraser)).toEqual([drawn.id])
        const erased = withStroke(drawn, eraser)
        expect(erased).toMatchObject({ width: drawn.width, height: drawn.height, view: drawn.view })
        expect(recolored(erased, '#00ff00').strokes.map(({ color }) => color)).toEqual([
            '#00ff00',
            eraser.color,
        ])
    })

    test('is read back as it was kept, without what is not a stroke', () => {
        const drawing = drawingOf(line([10, 10], [90, 60], { tool: 'brush' }))
        const document = { ...createBlankDocument(), layers: [drawing] }
        expect(parseDocument(JSON.parse(JSON.stringify(document)))).toEqual(document)
        const damaged = {
            ...document,
            layers: [
                {
                    ...drawing,
                    strokes: [...drawing.strokes, { tool: 'pencil', points: 'none' }, null],
                },
            ],
        }
        expect(parseDocument(damaged)).toEqual(document)
    })

    test('keeps its proportions when the page takes another size', () => {
        const drawing = drawingOf(line([100, 100], [200, 300]))
        const document = { ...createBlankDocument(), layers: [drawing] }
        const { layers } = resizePage(document, { width: 540, height: 540 }, layer =>
            layer.kind === 'text' ? 0 : layer.height
        )
        const [small] = layers as [DrawingLayer]
        expect(small.width).toBeCloseTo(drawing.width / 2)
        expect(onDrawing(small, { x: 75, y: 100 }, 0)).toBe(true)
    })

    test('a brush fills its whole line, however sharply it bends or crosses itself', () => {
        const stroke = line([0, 0], [0, 0], {
            tool: 'brush',
            size: 30,
            points: [0, 0, 1, 90, 10, 1, 20, 24, 0.8, 95, 60, 1, 40, -30, 0.6, 38, 80, 1],
        })
        const path: [number, number][] = []
        traceStroke(stroke, {
            moveTo: (x, y) => void path.push([x, y]),
            lineTo: (x, y) => void path.push([x, y]),
            quadraticCurveTo: () => undefined,
            closePath: () => undefined,
        })
        /** How many times the outline goes around a point: a canvas fills what is not zero. */
        const turns = (x: number, y: number) =>
            path.reduce((sum, [ax, ay], index) => {
                const [bx, by] = path[(index + 1) % path.length]!
                const left = (bx - ax) * (y - ay) - (x - ax) * (by - ay)
                if (ay <= y && by > y && left > 0) return sum + 1
                return ay > y && by <= y && left < 0 ? sum - 1 : sum
            }, 0)
        const drawing = drawingOf({ ...stroke, tool: 'pencil', size: 0.1 })
        let seen = 0
        for (let x = -5; x <= 100; x += 1)
            for (let y = -35; y <= 85; y += 1) {
                // Well inside: the curve leaves the corners of the line it follows.
                if (!onDrawing(drawing, { x, y }, 1.5)) continue
                const corner = [90, 20, 95, 40].some(
                    (at, index) => Math.hypot(at - x, [10, 24, 60, -30][index]! - y) < 32
                )
                if (corner) continue
                seen += 1
                expect(turns(x, y)).not.toBe(0)
            }
        expect(seen).toBeGreaterThan(20)
        expect(turns(-40, 0)).toBe(0)
    })
})
