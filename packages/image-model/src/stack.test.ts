import { describe, expect, it } from 'bun:test'

import {
    createPhotoDocument,
    createShape,
    parseDocument,
    type ImageDocument,
    type Layer,
} from './image-document'
import {
    copyLayers,
    groupLayers,
    layersBounds,
    placeAbove,
    reorder,
    scaleLayers,
    turnLayers,
    ungroupLayers,
    wholeGroup,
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
            const joined = layer.group !== null && layers[index - 1]?.group === layer.group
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
        expect(wholeGroup(grouped, ['a', 'c'])).toBeString()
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
        expect(placeAbove(grouped, ['b'], 'd').layers.at(-1)!.group).toBeNull()
        // A group dropped inside another lands above it instead.
        const both = groupLayers({ ...grouped, layers: [...grouped.layers, shape('e')] }, [
            'd',
            'e',
        ])
        expect(order(placeAbove(both, ['d', 'e'], 'b'))).toBe('photo a b.c d.e')
    })

    it('copies a group as a group of its own', () => {
        const grouped = groupLayers(document, ['a', 'b'])
        const [a, b] = copyLayers(
            grouped.layers.filter(({ group }) => group !== null),
            layer => ({ x: layer.x + 5 })
        )
        expect(a!.group).toBe(b!.group)
        expect(a!.group).not.toBe(grouped.layers.find(({ id }) => id === 'a')!.group)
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

    it('keeps groups in stored documents, and reads older ones without any', () => {
        const grouped = groupLayers(document, ['a', 'b'])
        expect(parseDocument(JSON.parse(JSON.stringify(grouped)))).toEqual(grouped)
        const old = JSON.parse(JSON.stringify(document)) as { layers: { group?: unknown }[] }
        for (const layer of old.layers) delete layer.group
        expect(parseDocument(old)).toEqual(document)
    })
})
