import { describe, expect, it, test } from 'bun:test'

import { applyChanges, DesignChangeError, placeLayers, type DesignChange } from './changes'
import { createBlankDocument, createText, type Layer } from './image-document'

const heightOf = (layer: Layer) => (layer.kind === 'text' ? layer.fontSize : layer.height)
const change = (...changes: DesignChange[]) =>
    applyChanges(createBlankDocument(), changes, heightOf)

describe('changes to a design', () => {
    it('add, set, order and remove layers', () => {
        const first = change(
            { do: 'page', width: 1200, height: 600, color: '#F4EFE6' },
            { do: 'add', layer: { kind: 'shape', shape: 'ellipse', fill: '#e5383b' } },
            { do: 'add', layer: { kind: 'text', text: 'Low tide', color: '#FFFFFF' } }
        )
        expect(first.document.page).toMatchObject({ width: 1200, height: 600, color: '#f4efe6' })
        const [shape, text] = first.added
        expect(first.document.layers.map(({ id }) => id)).toEqual([shape!, text!])
        const next = applyChanges(
            first.document,
            [
                {
                    do: 'set',
                    id: text!,
                    layer: { width: 300, shadow: { color: '#000000', x: 0, y: 4 } },
                },
                { do: 'order', ids: [text!], to: 'back' },
            ],
            heightOf
        ).document
        expect(next.layers[0]).toMatchObject({ text: 'Low tide', width: 300, autoWidth: false })
        expect(
            applyChanges(next, [{ do: 'remove', ids: [shape!] }], heightOf).document.layers
        ).toHaveLength(1)
    })

    it('keeps the case of a hashtag while normalizing the text color', () => {
        const { document } = change({
            do: 'add',
            layer: { kind: 'text', text: '#HighTide', color: '#AABBCC' },
        })
        expect(document.layers[0]).toMatchObject({ text: '#HighTide', color: '#aabbcc' })
    })

    it('stand where they are asked to, once measured', () => {
        const { document, places } = change({
            do: 'add',
            layer: { kind: 'text', text: 'Tide', width: 200, fontSize: 50 },
            place: { x: 'center', y: 'bottom', margin: 40 },
        })
        expect(placeLayers(document, places, heightOf).layers[0]).toMatchObject({
            x: 440,
            y: 1080 - 40 - 50,
        })
    })

    it('keeps both margins when placing a layer one axis at a time', () => {
        const title = createText({ id: 'title', text: 'Tide', x: 0, y: 0 })
        const { document, places } = applyChanges(
            { ...createBlankDocument(), layers: [title] },
            [
                { do: 'place', id: title.id, place: { x: 'left', margin: 20 } },
                { do: 'place', id: title.id, place: { y: 'top', margin: 40 } },
            ],
            heightOf
        )
        expect(placeLayers(document, places, heightOf).layers[0]).toMatchObject({ x: 20, y: 40 })
    })

    it('say what is wrong and change nothing', () => {
        const wrong: [DesignChange, RegExp][] = [
            [
                { do: 'add', layer: { kind: 'text', color: 'red' } },
                /color cannot be "red": .*#rrggbb/,
            ],
            [{ do: 'add', layer: { kind: 'text', typeface: 'Comic Sans' } }, /typeface .*grotesk/],
            [{ do: 'add', layer: { kind: 'text', opacity: 40 } }, /opacity cannot be 40/],
            [{ do: 'add', layer: { kind: 'shape', text: 'no' } }, /a shape layer has no text/],
            [{ do: 'add', layer: { kind: 'vector', svg: '<html/>' } }, /svg is not a drawing/],
            [{ do: 'set', id: 'nobody', layer: { x: 1 } }, /no layer has the id nobody/],
            [{ do: 'page', width: 9000 }, /16 to 4096/],
            [{ do: 'page', color: 'blue' }, /color cannot be "blue"/],
        ]
        for (const [part, message] of wrong) {
            let said: unknown
            try {
                change({ do: 'page', width: 500 }, part)
            } catch (error) {
                said = error
            }
            expect(said).toBeInstanceOf(DesignChangeError)
            expect((said as DesignChangeError).index).toBe(1)
            expect((said as Error).message).toMatch(message)
        }
    })
})

it('a text keeps its own height, and is never a column of letters', () => {
    const { document } = change(
        {
            do: 'add',
            layer: { kind: 'text', text: 'Low tide', fontSize: 80, height: 10, width: 4 },
        },
        { do: 'add', layer: { kind: 'text', text: 'Low tide', fontSize: 80, width: 300 } }
    )
    expect(document.layers.map(layer => layer.kind === 'text' && layer.autoWidth)).toEqual([
        true,
        false,
    ])
})

test('a centered text stays in the middle when its words change', () => {
    const title = createText({ id: 'title', text: 'Tide', width: 200, x: 440 })
    const aside = createText({ id: 'aside', text: 'Tide', width: 200, x: 40 })
    const document = { ...createBlankDocument(), layers: [title, aside] }
    const { places } = applyChanges(
        document,
        [
            { do: 'set', id: 'title', layer: { text: 'High tide' } },
            { do: 'set', id: 'aside', layer: { text: 'High tide' } },
        ],
        () => 90
    )
    expect(places).toEqual([['title', { x: 'center' }]])
})

test('an unknown layer is answered with the ones there are', () => {
    const title = createText({ id: 't1', text: 'Low tide' })
    const document = { ...createBlankDocument(), layers: [title] }
    expect(() => applyChanges(document, [{ do: 'remove', ids: ['title'] }], () => 90)).toThrow(
        'The layers are t1 (text "Low tide")'
    )
})
