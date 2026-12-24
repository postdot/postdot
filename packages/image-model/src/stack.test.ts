import { describe, expect, it } from 'bun:test'

import {
    createPhotoDocument,
    createShape,
    parseDocument,
    type ImageDocument,
    type Layer,
} from './image-document'
import {
    alignLayers,
    canUngroup,
    copyLayers,
    groupLayers,
    layersBounds,
    pickBeside,
    pickInside,
    placeAbove,
    renameLayers,
    reorder,
    scaleLayers,
    stackRows,
    turnLayers,
    ungroupLayers,
    wholeGroup,
    withGroup,
    withGroups,
} from './stack'

const heightOf = (layer: Layer) => (layer.kind === 'text' ? layer.fontSize : layer.height)
const shape = (id: string, x = 0) =>
    createShape('rect', '#111111', { id, x, y: 0, width: 100, height: 100 })
const start = createPhotoDocument('asset', { width: 1000, height: 1000 })
const document: ImageDocument = {
    ...start,
    layers: [{ ...start.layers[0]!, id: 'photo' }, ...['a', 'b', 'c', 'd'].map(id => shape(id))],
}
/** The stack, bottom to top, with a dot between the members of a group. */
const order = ({ layers }: ImageDocument) =>
    layers
        .map((layer, index) => {
            const joined =
                layer.groups.length > 0 && layers[index - 1]?.groups[0]?.id === layer.groups[0]!.id
            return `${index === 0 ? '' : joined ? '.' : ' '}${layer.id}`
        })
        .join('')

describe('the stack', () => {
    it('moves objects while the photo stays underneath', () => {
        const move = (ids: string[], to: Parameters<typeof reorder>[2]) =>
            order(reorder(document, new Set(ids), to))
        expect(move(['a'], 'front')).toBe('photo b c d a')
        expect(move(['c'], 'back')).toBe('photo c a b d')
        expect(move(['a'], 'forward')).toBe('photo b a c d')
        expect(move(['a'], 'backward')).toBe('photo a b c d')
        expect(move(['a', 'b'], 'forward')).toBe('photo c a b d')
        expect(order(placeAbove(document, ['c'], null))).toBe('photo c a b d')
        expect(order(placeAbove(document, ['photo'], 'd'))).toBe(order(document))
    })

    it('groups objects where the highest of them is', () => {
        const grouped = groupLayers(document, ['a', 'c'])
        expect(order(grouped)).toBe('photo b a.c d')
        expect(withGroups(grouped, ['a', 'b'])).toEqual(['a', 'c', 'b'])
        expect(wholeGroup(grouped, ['a', 'c'])).toMatchObject({ name: null })
        expect(wholeGroup(grouped, ['a'])).toBeNull()
        expect(order(ungroupLayers(grouped, ['c']))).toBe('photo b a c d')
        expect(groupLayers(document, ['photo', 'a'])).toBe(document)
    })

    it('moves a group in one piece, and its members inside it', () => {
        const grouped = groupLayers(document, ['b', 'c'])
        const move = (ids: string[], to: Parameters<typeof reorder>[2]) =>
            order(reorder(grouped, new Set(ids), to))
        expect(move(['b', 'c'], 'forward')).toBe('photo a d b.c')
        expect(move(['a'], 'forward')).toBe('photo b.c a d')
        expect(move(['b'], 'forward')).toBe('photo a c.b d')
        expect(move(['b'], 'front')).toBe('photo a c.b d')
    })

    it('lets a dropped layer join a group or leave it', () => {
        const grouped = groupLayers(document, ['b', 'c'])
        expect(order(placeAbove(grouped, ['d'], 'b'))).toBe('photo a b.d.c')
        expect(order(placeAbove(grouped, ['b'], 'd'))).toBe('photo a c d b')
        expect(placeAbove(grouped, ['b'], 'd').layers.at(-1)!.groups).toEqual([])
        // A group dropped among another goes in it whole.
        const both = groupLayers({ ...grouped, layers: [...grouped.layers, shape('e')] }, [
            'd',
            'e',
        ])
        const nested = placeAbove(both, ['d', 'e'], 'b')
        expect(order(nested)).toBe('photo a b.d.e.c')
        expect(withGroup(nested, 'd')).toEqual(['b', 'd', 'e', 'c'])
        expect(wholeGroup(nested, ['d', 'e'])).not.toBeNull()
    })

    it('puts groups inside groups, and takes one level apart at a time', () => {
        const pair = groupLayers(document, ['a', 'b'])
        const nested = groupLayers(pair, ['a', 'b', 'c'])
        expect(order(nested)).toBe('photo a.b.c d')
        expect(withGroup(nested, 'a')).toEqual(['a', 'b', 'c'])
        const move = (ids: string[], to: Parameters<typeof reorder>[2]) =>
            order(reorder(nested, new Set(ids), to))
        expect(move(['a', 'b'], 'front')).toBe('photo c.a.b d')
        expect(move(['a'], 'front')).toBe('photo b.a.c d')
        const outer = ungroupLayers(nested, ['a', 'b', 'c'])
        expect(order(outer)).toBe('photo a.b c d')
        expect(canUngroup(outer, ['a', 'b'])).toBe(true)
        expect(canUngroup(ungroupLayers(outer, ['a', 'b']), ['a', 'b'])).toBe(false)
        // Grouping part of a group with something outside takes that part out of it.
        const taken = groupLayers(nested, ['a', 'd'])
        expect(order(taken)).toBe('photo b.c a.d')
    })

    it('goes one level deeper on each second press, and stays there beside it', () => {
        const nested = groupLayers(groupLayers(document, ['a', 'b']), ['a', 'b', 'c'])
        expect(pickBeside(nested, [], 'a')).toEqual(['a', 'b', 'c'])
        expect(pickInside(nested, ['a', 'b', 'c'], 'a')).toEqual(['a', 'b'])
        expect(pickInside(nested, ['a', 'b'], 'a')).toEqual(['a'])
        expect(pickBeside(nested, ['a', 'b'], 'c')).toEqual(['c'])
        expect(pickBeside(nested, ['c'], 'a')).toEqual(['a', 'b'])
        expect(pickBeside(nested, ['a'], 'b')).toEqual(['b'])
        expect(pickBeside(nested, ['a'], 'd')).toEqual(['d'])
    })

    it('lists the stack as a tree, the top first', () => {
        const nested = groupLayers(groupLayers(document, ['a', 'b']), ['a', 'b', 'c'])
        const list = (closed: string[] = []) =>
            stackRows(nested, new Set(closed)).map(
                ({ group, layers, path }) =>
                    '  '.repeat(path.length) + (group ? `(${layers.length})` : layers[0]!.id)
            )
        expect(list()).toEqual(['d', '(3)', '  c', '  (2)', '    b', '    a', 'photo'])
        expect(list([wholeGroup(nested, ['a', 'b'])!.id])).toEqual([
            'd',
            '(3)',
            '  c',
            '  (2)',
            'photo',
        ])
    })

    it('forgets a group that holds a single thing', () => {
        const nested = groupLayers(groupLayers(document, ['a', 'b']), ['a', 'b', 'c'])
        const without = (...ids: string[]) => ({
            ...nested,
            layers: nested.layers.filter(({ id }) => !ids.includes(id)),
        })
        expect(pickInside(without('c'), ['a', 'b'], 'a')).toEqual(['a'])
        expect(withGroup(without('b', 'c'), 'a')).toEqual(['a'])
    })

    it('names a layer or a group, and the name follows a copy', () => {
        const grouped = groupLayers(document, ['a', 'b'])
        const named = renameLayers(renameLayers(grouped, ['a', 'b'], ' Header '), ['a'], 'Logo')
        expect(wholeGroup(named, ['a', 'b'])!.name).toBe('Header')
        expect(named.layers.map(({ name }) => name)).toEqual([null, 'Logo', null, null, null])
        expect(parseDocument(JSON.parse(JSON.stringify(named)))).toEqual(named)
        const [copy] = copyLayers(named.layers.slice(1, 3), () => ({}))
        expect(copy).toMatchObject({ name: 'Logo', groups: [{ name: 'Header' }] })
        expect(renameLayers(named, ['a'], '  ').layers[1]!.name).toBeNull()
    })

    it('copies a group as a group of its own', () => {
        const grouped = groupLayers(document, ['a', 'b'])
        const [a, b] = copyLayers(
            grouped.layers.filter(({ groups }) => groups.length > 0),
            layer => ({ x: layer.x + 5 })
        )
        expect(a!.groups).toEqual(b!.groups)
        expect(a!.groups).not.toEqual(grouped.layers.find(({ id }) => id === 'a')!.groups)
        expect(a).toMatchObject({ x: 5 })
        expect(a!.id).not.toBe('a')
    })

    it('scales and turns several objects as one picture', () => {
        const pair = [shape('a', 0), shape('b', 300)]
        expect(layersBounds(scaleLayers(pair, 2, { x: 0, y: 0 }, heightOf), heightOf)).toEqual({
            x: 0,
            y: 0,
            width: 800,
            height: 200,
        })
        const turned = layersBounds(turnLayers(pair, 90, { x: 200, y: 50 }, heightOf), heightOf)
        expect(Math.round(turned.width)).toBe(100)
        expect(Math.round(turned.height)).toBe(400)
        expect(Math.round(turned.x)).toBe(150)
    })

    it('lines one object up with the page, several with each other, a group as one', () => {
        const at = (id: string, x: number): Layer => ({ ...shape(id, x), y: x })
        const loose = { ...document, layers: [at('a', 0), at('b', 300), at('c', 500)] }
        const xs = ({ layers }: ImageDocument) => layers.map(({ x }) => x)
        expect(xs(alignLayers(loose, ['a'], 'x', 0.5, heightOf))).toEqual([450, 300, 500])
        expect(xs(alignLayers(loose, ['a', 'b'], 'x', 1, heightOf))).toEqual([300, 300, 500])
        const grouped = groupLayers(loose, ['a', 'b'])
        expect(xs(alignLayers(grouped, ['a', 'b'], 'x', 0.5, heightOf))).toEqual([300, 600, 500])
        expect(xs(alignLayers(grouped, ['a', 'b', 'c'], 'x', 1, heightOf))).toEqual([200, 500, 500])
        const locked = { ...loose, layers: loose.layers.map(item => ({ ...item, locked: true })) }
        expect(xs(alignLayers(locked, ['a'], 'x', 0.5, heightOf))).toEqual([0, 300, 500])
    })

    it('keeps groups in stored documents, and reads older ones without any', () => {
        const grouped = groupLayers(document, ['a', 'b'])
        expect(parseDocument(JSON.parse(JSON.stringify(grouped)))).toEqual(grouped)
        const old = JSON.parse(JSON.stringify(document)) as {
            layers: { group?: unknown; groups?: unknown; name?: unknown }[]
        }
        for (const layer of old.layers) {
            delete layer.groups
            delete layer.name
        }
        expect(parseDocument(old)).toEqual(document)
        // A layer used to hold the one group it could be in.
        for (const layer of old.layers.slice(1, 3)) layer.group = 'pair'
        expect(withGroup(parseDocument(old)!, 'a')).toEqual(['a', 'b'])
    })
})
