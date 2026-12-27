import { describe, expect, test } from 'bun:test'

import { createHistory } from './history'
import {
    createBlankDocument,
    createShape,
    type ImageDocument,
    type PathLayer,
} from './image-document'
import { isSmooth, pagePath, pathOf } from './path'
import { FINGER, pathGestures } from './path-gestures'
import { jointOf, PEN_AT_REST, penOf } from './pen'

/** An editor without a screen: each press reads what the one before left, as a render does. */
function editor(document: ImageDocument = createBlankDocument()) {
    const history = createHistory(document)
    let state = PEN_AT_REST
    let selection: string[] = []
    let done = false
    const pen = () => penOf(history, state, change => (state = change(state)))
    const gestures = () =>
        pathGestures({
            history,
            pen: pen(),
            selection,
            stroke: '#112233',
            px: value => value,
            around: () => [],
            onGuides: () => undefined,
            onMarquee: () => undefined,
            onSelect: ids => (selection = ids),
            onDone: () => (done = true),
        })
    const press =
        (what: 'draw' | 'gather' | 'shape', keys: Partial<typeof FINGER> = {}) =>
        (x: number, y: number, to?: [number, number]): void => {
            const gesture = gestures()[what]({ x, y }, FINGER)
            if (to) gesture?.move({ x: to[0], y: to[1] }, { ...FINGER, ...keys })
            gesture?.end(to !== undefined)
        }
    return {
        history,
        pen,
        draw: press('draw'),
        shape: press('shape'),
        gather: press('gather'),
        pullApart: press('shape', { altKey: true }),
        select: (ids: string[]) => (selection = ids),
        selection: () => selection,
        done: () => done,
        path: () =>
            history.read().layers.find((layer): layer is PathLayer => layer.kind === 'path'),
    }
}

const places = (layer: PathLayer | undefined) =>
    pagePath(layer!).map(({ x, y }) => [Math.round(x), Math.round(y)])

describe('drawing with the pen', () => {
    test('taps place points, and a tap near the first one closes the path', () => {
        const { draw, path, selection, done } = editor()
        draw(100, 100)
        draw(300, 100)
        draw(300, 300)
        expect(places(path())).toEqual([
            [100, 100],
            [300, 100],
            [300, 300],
        ])
        expect(selection()).toEqual([path()!.id])
        expect(done()).toBe(false)

        draw(112, 108)
        expect(path()!.closed).toBe(true)
        expect(path()!.points).toHaveLength(3)
        expect(done()).toBe(true)
    })

    test('a pull bends the line on both sides of the point', () => {
        const { draw, path } = editor()
        draw(100, 100)
        draw(300, 100, [340, 140])
        const [, last] = pagePath(path()!)
        expect(isSmooth(last!)).toBe(true)
        expect(last!.out).toEqual({ x: 40, y: 40 })
    })

    test('undoing takes the points back one by one', () => {
        const { draw, path, history } = editor()
        draw(100, 100)
        draw(300, 100)
        history.undo()
        expect(places(path())).toEqual([[100, 100]])
        draw(200, 250)
        expect(places(path())).toEqual([
            [100, 100],
            [200, 250],
        ])
        history.undo()
        history.undo()
        expect(path()).toBeUndefined()
    })

    test('a point alone leaves no path and no step behind', () => {
        const { draw, path, history, pen } = editor()
        draw(100, 100)
        pen().finish()
        expect(path()).toBeUndefined()
        expect(history.state().past).toHaveLength(0)
    })

    test('an open path goes on from the end that is pressed', () => {
        const line = pathOf(
            [
                { x: 100, y: 100, in: null, out: null },
                { x: 300, y: 100, in: null, out: null },
            ],
            false
        )
        const { draw, select, path } = editor({ ...createBlankDocument(), layers: [line] })
        select([line.id])
        draw(100, 100)
        draw(100, 300)
        expect(places(path())).toEqual([
            [300, 100],
            [100, 100],
            [100, 300],
        ])
    })
})

describe('moving points', () => {
    function square() {
        const layer = createShape('rect', '#112233', { x: 100, y: 100, width: 200, height: 200 })
        const open = editor({ ...createBlankDocument(), layers: [{ ...layer, radius: 0 }] })
        open.pen().shape(layer.id)
        return open
    }

    test('a shape becomes a path whose points a finger moves', () => {
        const { shape, path, pen } = square()
        shape(300, 300, [350, 340])
        expect(places(path())).toEqual([
            [100, 100],
            [300, 100],
            [350, 340],
            [100, 300],
        ])
        expect(pen().picked).toEqual([2])
    })

    test('a tap on the line adds a point, which can then be bent and removed', () => {
        const { shape, path, pen } = square()
        shape(200, 100)
        expect(path()!.points).toHaveLength(5)
        expect(pen().picked).toEqual([1])
        pen().join([1], true)
        expect(pen().smooth()).toBe(true)
        pen().removePicked()
        expect(path()!.points).toHaveLength(4)
        expect(pen().picked).toEqual([])
    })

    test('a tap beside the path lets go of the point, then of the path', () => {
        const { shape, pen } = square()
        shape(100, 100)
        shape(600, 600)
        expect(pen().picked).toEqual([])
        expect(pen().shaped).not.toBeNull()
        shape(600, 600)
        expect(pen().shaped).toBeNull()
    })

    test('undoing the change of a shape into a path leaves its points', () => {
        const { history, pen } = square()
        history.undo()
        expect(pen().shaped).toBeNull()
    })

    test('points are picked one by one or by an area, then move together', () => {
        const { draw, gather, shape, path, pen } = editor()
        for (const [x, y] of [
            [100, 100],
            [300, 100],
            [300, 300],
            [100, 300],
        ] as const)
            draw(x, y)
        pen().finish()
        pen().shape(path()!.id)
        gather(100, 100)
        gather(300, 100)
        expect(pen().picked).toEqual([0, 1])
        // On the line and beside it, nothing is added and nothing is let go.
        gather(200, 100)
        gather(600, 600)
        expect(path()!.points).toHaveLength(4)
        expect(pen().picked).toEqual([0, 1])
        gather(300, 100)
        expect(pen().picked).toEqual([0])
        gather(250, 250, [350, 350])
        expect(pen().picked).toEqual([0, 2])

        shape(100, 100, [110, 150])
        expect(places(path())).toEqual([
            [110, 150],
            [300, 100],
            [310, 350],
            [100, 300],
        ])
    })

    test('the handles of a smooth point part when one is pulled alone', () => {
        const { draw, pullApart, path, pen } = editor()
        draw(100, 100)
        draw(300, 100, [340, 100])
        draw(500, 100)
        pen().finish()
        pen().shape(path()!.id)
        pen().pick([1])
        expect(jointOf(pen())).toBe('smooth')
        pullApart(340, 100, [300, 180])
        const { in: before, out: after } = pagePath(path()!)[1]!
        expect([Math.round(before!.x), Math.round(before!.y)]).toEqual([-40, 0])
        expect([Math.round(after!.x), Math.round(after!.y)]).toEqual([0, 80])
        expect(jointOf(pen())).toBe('apart')
        pen().join([1], false)
        expect(jointOf(pen())).toBe('corner')
    })
})
