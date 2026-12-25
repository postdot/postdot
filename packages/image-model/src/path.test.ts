import { describe, expect, test } from 'bun:test'

import { applyChanges } from './changes'
import { rotatePlacedBox } from './geometry'
import {
    createBlankDocument,
    createShape,
    MAX_PATH_POINTS,
    parseDocument,
    resizePage,
    type PathLayer,
    type PathPoint,
} from './image-document'
import {
    atRightAngle,
    boxPath,
    cornerPoint,
    isSmooth,
    nearestOnPath,
    onPath,
    pagePath,
    pathBounds,
    pathFromShape,
    pathOf,
    pulledPoint,
    withHandle,
    withJoint,
    withPagePath,
    withPointAt,
} from './path'

const corners = (...at: [number, number][]) => at.map(([x, y]) => cornerPoint({ x, y }))
/** An arch from one foot to the other, 75 high. */
const arch: PathPoint[] = [
    { x: 100, y: 200, in: null, out: { x: 0, y: -100 } },
    { x: 300, y: 200, in: { x: 0, y: -100 }, out: null },
]
const close = (one: readonly PathPoint[], other: readonly PathPoint[]) => {
    expect(one).toHaveLength(other.length)
    one.forEach((point, index) => {
        expect(point.x).toBeCloseTo(other[index]!.x, 1)
        expect(point.y).toBeCloseTo(other[index]!.y, 1)
        for (const side of ['in', 'out'] as const) {
            expect(point[side]?.x ?? 0).toBeCloseTo(other[index]![side]?.x ?? 0, 1)
            expect(point[side]?.y ?? 0).toBeCloseTo(other[index]![side]?.y ?? 0, 1)
        }
    })
}

describe('the box of a path', () => {
    test('goes to the top of a curve, not to its handles', () => {
        expect(pathBounds(arch, false)).toEqual({ x: 100, y: 125, width: 200, height: 75 })
    })

    test('holds the points where they were put, whatever was done to the layer', () => {
        const drawn = pathOf(arch, false)
        close(pagePath(drawn), arch)
        const turned: PathLayer = {
            ...drawn,
            ...rotatePlacedBox({ ...drawn, width: 400, height: 60 }, 30),
        }
        const shown = pagePath(turned)
        const moved = shown.map((point, index) =>
            index === 0 ? { ...point, x: point.x - 80, y: point.y + 40 } : point
        )
        const edited = withPagePath(turned, moved)
        expect(edited.rotation).toBe(30)
        close(pagePath(edited), moved)
    })

    test('has a side even where the line is level', () => {
        const level = pathOf(corners([10, 50], [110, 50]), false)
        expect([level.y, level.height]).toEqual([49.5, 1])
        close(pagePath(level), corners([10, 50], [110, 50]))
    })
})

describe('pointing at a path', () => {
    test('finds the line, and the area only when it is filled', () => {
        const triangle = corners([0, 0], [100, 0], [0, 100])
        const empty = pathOf(triangle, true, { strokeWidth: 4 })
        expect(onPath(empty, { x: 50, y: 3 }, 2)).toBe(true)
        expect(onPath(empty, { x: 25, y: 25 }, 2)).toBe(false)
        const full = { ...empty, fill: '#ff0000' }
        expect(onPath(full, { x: 25, y: 25 }, 0)).toBe(true)
        expect(onPath(full, { x: 90, y: 90 }, 0)).toBe(false)
        // The side that closes it is part of the line only when it is closed.
        expect(onPath(empty, { x: 0, y: 50 }, 2)).toBe(true)
        expect(onPath({ ...empty, closed: false }, { x: 0, y: 50 }, 2)).toBe(false)
    })

    test('a point added to a curve leaves the curve as it was', () => {
        const hit = nearestOnPath(arch, false, { x: 150, y: 100 })!
        const more = withPointAt(arch, hit)
        expect(more).toHaveLength(3)
        expect(isSmooth(more[1]!)).toBe(true)
        for (const x of [110, 160, 200, 260]) {
            const from = nearestOnPath(arch, false, { x, y: 90 })!
            expect(nearestOnPath(more, false, from.at)!.distance).toBeLessThan(0.1)
        }
    })

    test('a point can be added between the last and the first of a closed path', () => {
        const square = corners([0, 0], [100, 0], [100, 100], [0, 100])
        const hit = nearestOnPath(square, true, { x: -5, y: 50 })!
        expect(withPointAt(square, hit).at(-1)).toMatchObject({ x: 0, y: 50 })
    })
})

describe('the handles of a point', () => {
    const smooth = pulledPoint({ x: 0, y: 0 }, { x: 40, y: 0 })

    test('stay opposite until they are broken apart', () => {
        const turned = withHandle(smooth, 'out', { x: 0, y: 60 }, false)
        expect(turned.in!.x).toBeCloseTo(0)
        expect(turned.in!.y).toBeCloseTo(-60)
        const broken = withHandle(smooth, 'out', { x: 0, y: 60 }, true)
        expect(broken.in).toEqual({ x: -40, y: 0 })
        // From then on, each goes its own way.
        expect(withHandle(broken, 'out', { x: 9, y: 9 }, false).in).toEqual({ x: -40, y: 0 })
    })

    test('of different lengths keep them, and their line', () => {
        const uneven = { ...smooth, in: { x: -10, y: 0 } }
        expect(withHandle(uneven, 'out', { x: 0, y: 60 }, false).in!.y).toBeCloseTo(-10)
    })

    test('come and go with the kind of the point', () => {
        const peak = corners([0, 0], [100, 100], [200, 0])
        const round = withJoint(peak, false, 1, true)
        expect(isSmooth(round[1]!)).toBe(true)
        // Level, as its neighbors are.
        expect(round[1]!.out!.y).toBeCloseTo(0)
        expect(withJoint(round, false, 1, false)).toEqual(peak)
        const foot = withJoint(peak, false, 0, true)
        expect(isSmooth(foot[0]!)).toBe(true)
        const broken = withHandle(smooth, 'out', { x: 0, y: 60 }, true)
        expect(isSmooth(withJoint([broken], false, 0, true)[0]!)).toBe(true)
    })

    test('and the next point hold to 45 degrees', () => {
        const at = atRightAngle({ x: 10, y: 10 }, { x: 110, y: 22 })
        expect(at.x).toBeCloseTo(110)
        expect(at.y).toBeCloseTo(10)
        const slope = atRightAngle({ x: 0, y: 0 }, { x: 90, y: 110 })
        expect(slope.x).toBeCloseTo(slope.y)
    })
})

describe('a shape made a path', () => {
    test('keeps its place, its turn and its look', () => {
        const box = { x: 40, y: 60, width: 200, height: 100, rotation: 20 }
        const oval = createShape('ellipse', '#00ff00', { ...box, stroke: '#0000ff' })
        const path = pathFromShape(oval)
        expect(path).toMatchObject({ id: oval.id, fill: '#00ff00', stroke: '#0000ff' })
        for (const side of ['x', 'y', 'width', 'height', 'rotation'] as const)
            expect(path[side]).toBeCloseTo(box[side], 1)
        expect(path.points).toHaveLength(4)
        expect(path.points.every(isSmooth)).toBe(true)
    })

    test('has the points its outline needs', () => {
        const made = (shape: Parameters<typeof createShape>[0], radius = 0) =>
            pathFromShape(createShape(shape, '#000000', { width: 100, height: 100, radius }))
        expect(made('rect').points).toHaveLength(4)
        expect(made('rect', 10).points).toHaveLength(8)
        expect(made('rect', 50).points).toHaveLength(4)
        expect(made('line')).toMatchObject({ closed: false, fill: null, stroke: '#000000' })
        expect(made('arrow')).toMatchObject({ closed: true, fill: '#000000', stroke: null })
    })
})

describe('a path in a document', () => {
    const stored = (path: object) => ({
        ...createBlankDocument(),
        layers: [{ ...pathOf(arch, false), ...path }],
    })
    const read = (path: object) =>
        parseDocument(JSON.parse(JSON.stringify(stored(path))))!.layers[0] as PathLayer | undefined

    test('is read as it was written', () => {
        const path = pathOf(arch, true, { fill: '#ff0000', cap: 'butt', join: 'miter' })
        expect(read(path)).toEqual(path)
    })

    test('is refused when a point says nothing, or when there are too many', () => {
        expect(
            read({
                points: [
                    { x: 0, y: 0 },
                    { x: 'far', y: 0 },
                ],
            })
        ).toBeUndefined()
        expect(read({ points: [{ x: 0, y: 0 }] })).toBeUndefined()
        expect(read({ points: 'M0 0' })).toBeUndefined()
        const many = Array.from({ length: MAX_PATH_POINTS + 1 }, (_, x) => ({ x, y: 0 }))
        expect(read({ points: many })).toBeUndefined()
        expect(read({ points: many.slice(1) })!.points).toHaveLength(MAX_PATH_POINTS)
    })

    test('stays within what can be drawn, whatever it says', () => {
        const wild = read({
            x: 1e300,
            width: 1e300,
            strokeWidth: 1e9,
            view: { x: -1e300, y: 0, width: 1e-300, height: 0 },
            points: [
                { x: 1e300, y: 0, in: { x: -1e300, y: 1e300 } },
                { x: 1, y: 1, out: { x: 1e200, y: 0 } },
            ],
        })!
        const numbers = boxPath(wild).flatMap(({ x, y, in: a, out: b }) => [
            x,
            y,
            a?.x ?? 0,
            b?.x ?? 0,
        ])
        for (const value of [...numbers, wild.x, wild.strokeWidth]) {
            expect(Number.isFinite(value)).toBe(true)
            expect(Math.abs(value)).toBeLessThan(1e12)
        }
    })

    test('grows with its page, line included', () => {
        const page = resizePage(
            { ...createBlankDocument(), layers: [pathOf(arch, false, { strokeWidth: 10 })] },
            { width: 2160, height: 2160 },
            layer => (layer.kind === 'text' ? 0 : layer.height)
        )
        const path = page.layers[0] as PathLayer
        expect(path.strokeWidth).toBe(20)
        close(
            pagePath(path),
            arch.map(point => ({
                x: point.x * 2,
                y: point.y * 2,
                in: point.in && { x: 0, y: point.in.y * 2 },
                out: point.out && { x: 0, y: point.out.y * 2 },
            }))
        )
    })
})

describe('changing a path from outside', () => {
    const change = (document: ReturnType<typeof createBlankDocument>, layer: object, id?: string) =>
        applyChanges(
            document,
            [
                id === undefined
                    ? { do: 'add', layer: { kind: 'path', ...layer } }
                    : { do: 'set', id, layer: { ...layer } },
            ],
            item => (item.kind === 'text' ? 0 : item.height)
        ).document
    const points = [
        { x: 100, y: 200, out: { x: 0, y: -100 } },
        { x: 300, y: 200, in: { x: 0, y: -100 } },
    ]

    test('points are written on the page, and the box fits them', () => {
        const added = change(createBlankDocument(), { points, stroke: '#ff0000' })
        const path = added.layers[0] as PathLayer
        expect(path).toMatchObject({ x: 100, y: 125, width: 200, height: 75, closed: false })
        const next = change(added, { points: [...points, { x: 300, y: 400 }] }, path.id)
        expect(next.layers[0]).toMatchObject({ x: 100, y: 125, width: 200, height: 275 })
        // Moved first, the points that did not change stay where they show.
        const moved = change(change(added, { x: 500 }, path.id), { closed: true, points }, path.id)
        expect(moved.layers[0]).toMatchObject({ x: 500, y: 125, closed: true })
    })

    test('a box asked for holds the points', () => {
        const box = { x: 0, y: 0, width: 400, height: 150 }
        const { layers } = change(createBlankDocument(), { points, ...box })
        const path = layers[0] as PathLayer
        expect(path).toMatchObject(box)
        expect(pagePath(path)[0]).toMatchObject({ x: 0, y: 150 })
    })

    test('what cannot be read is refused in words', () => {
        const blank = createBlankDocument()
        expect(() => change(blank, { points: [{ x: 1 }] })).toThrow('points cannot be read')
        expect(() => change(blank, {})).toThrow()
        expect(() => change(blank, { points, cap: 'pointed' })).toThrow('round, butt or square')
    })
})
