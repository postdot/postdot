import { expect, test } from 'bun:test'

import { createBlankDocument, createShape, type ImageDocument, type Layer } from './image-document'
import { mergeDocuments } from './merge'

const [sky, sea, boat, bird] = ['sky', 'sea', 'boat', 'bird'].map(id =>
    createShape('rect', '#ffffff', { id })
) as [Layer, Layer, Layer, Layer]
const page = (...layers: Layer[]): ImageDocument => ({ ...createBlankDocument(), layers })
const ids = ({ layers }: ImageDocument) => layers.map(({ id }) => id)
const base = page(sky, sea, boat)

test('changes made apart are both there, also on the same layer', () => {
    const merged = mergeDocuments(
        base,
        { ...page(sky, { ...sea, x: 40 }, boat), page: { ...base.page, color: '#000000' } },
        page(sky, { ...sea, opacity: 0.5, x: 0 }, { ...boat, y: 9 })
    )
    expect(merged.layers[1]).toMatchObject({ x: 40, opacity: 0.5 })
    expect(merged.layers[2]).toMatchObject({ y: 9 })
    expect(merged.page.color).toBe('#000000')
})

test('changed by both, a field stays as it is here', () => {
    const merged = mergeDocuments(base, page({ ...sky, x: 1 }), page({ ...sky, x: 2 }))
    expect(merged.layers[0]).toMatchObject({ x: 1 })
})

test('added layers keep their place, deleted ones do not come back', () => {
    expect(ids(mergeDocuments(base, page(sky, bird, sea, boat), page(sky, boat)))).toEqual([
        'sky',
        'bird',
        'boat',
    ])
    expect(ids(mergeDocuments(base, page(sky, boat), page(sky, sea, boat, bird)))).toEqual([
        'sky',
        'boat',
        'bird',
    ])
})

test('a layer deleted on one side and changed on the other stays', () => {
    expect(ids(mergeDocuments(base, page(sky, { ...sea, x: 3 }, boat), page(sky, boat)))).toEqual(
        ids(base)
    )
})

test('a new order holds, whoever chose it', () => {
    const changed = { ...sky, x: 5 }
    expect(ids(mergeDocuments(base, page(boat, sky, sea), page(changed, sea, boat)))).toEqual([
        'boat',
        'sky',
        'sea',
    ])
    expect(ids(mergeDocuments(base, page(changed, sea, boat), page(boat, sky, sea)))).toEqual([
        'boat',
        'sky',
        'sea',
    ])
})
