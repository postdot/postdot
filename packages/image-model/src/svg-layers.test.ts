import { describe, expect, it } from 'bun:test'

import { applyChanges, DesignChangeError, type DesignChange } from './changes'
import { createBlankDocument, createShape, MAX_LAYERS, parseDocument } from './image-document'
import { groupsOf } from './stack'
import { readColor } from './svg-color'
import { canSplit, splitVector } from './svg-layers'
import { readContours, writeContour } from './svg-path'

const svg = (inside: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${inside}</svg>`
const add = (inside: string, more: object = {}): DesignChange => ({
    do: 'add',
    layer: { kind: 'vector', svg: svg(inside), width: 200, height: 200 },
    ...more,
})
const changed = (...changes: DesignChange[]) =>
    applyChanges(createBlankDocument(), changes, layer =>
        layer.kind === 'text' ? 40 : layer.height
    )

const plant = `
    <g id="plant"><g id="leftLeaf"><path d="M0 0h20v20z" fill="#2d6a4f"/><circle cx="20" cy="20" r="5"/></g>
    <rect id="g12" x="40" y="60" width="20" height="30" fill="#7f4f24"/></g>
    <g id="big-sun"><circle cx="80" cy="20" r="10" fill="gold"/></g>`

describe('taking a drawing apart', () => {
    it('places it first, and keeps its groups and the names someone gave', () => {
        const { document, added } = changed(
            add(plant, { split: true, place: { x: 'right', y: 'top', margin: 0 } })
        )
        expect(added).toEqual(document.layers.map(({ id }) => id))
        expect(document.layers.map(({ kind, name }) => [kind, name])).toEqual([
            ['path', null],
            ['shape', null],
            ['shape', null],
            ['shape', 'Big sun'],
        ])
        expect([...groupsOf(document).values()].map(path => path.map(({ name }) => name))).toEqual([
            [null, 'Plant', 'Left leaf'],
            [null, 'Plant', 'Left leaf'],
            [null, 'Plant'],
            [null],
        ])
        expect(document.layers[3]).toMatchObject({ x: 1020, y: 20, width: 40, fill: '#ffd700' })
        expect(parseDocument(JSON.parse(JSON.stringify(document)))).toEqual(document)
    })

    it('says why when asked for something that does not come apart', () => {
        const { document, added } = changed(add(plant))
        const later = applyChanges(document, [{ do: 'split', ids: added }], () => 0)
        expect(later.added).toHaveLength(4)
        const one = '<filter id="f"/><path d="M0 0h9v9z" filter="url(#f)"/>'
        const whole = changed(add(one, { split: true }))
        expect(whole.document.layers.map(({ kind }) => kind)).toEqual(['vector'])
        expect(() =>
            applyChanges(whole.document, [{ do: 'split', ids: whole.added }], () => 0)
        ).toThrow(DesignChangeError)
        expect(() => changed({ do: 'add', layer: { kind: 'vector' } })).toThrow(/needs svg/u)
        const [layer] = document.layers
        expect(canSplit(document, layer!)).toBe(true)
        expect(canSplit(document, { ...layer!, opacity: 0.5 })).toBe(false)
        expect(canSplit(document, createShape('rect', '#000000'))).toBe(false)
    })

    it('never makes more layers than a design holds, and leaves the others where they are', () => {
        const dots = Array.from({ length: 90 }, (_, at) => `<circle cx="${at}" cy="50" r="1"/>`)
        const { document, added } = changed(
            ...Array.from({ length: 50 }, (): DesignChange => ({
                do: 'add',
                layer: { kind: 'shape' },
            })),
            add(dots.join('')),
            { do: 'add', layer: { kind: 'text', text: 'On top' } }
        )
        const split = splitVector(document, added[50]!)!
        expect(split.document.layers).toHaveLength(MAX_LAYERS)
        expect(split.document.layers.at(-1)).toMatchObject({ text: 'On top' })
    })

    it('writes simple texts as texts, standing on the same line', () => {
        const { document } = changed(
            add(
                `<circle cx="50" cy="50" r="40" fill="#fff"/>
                <text x="50" y="60" font-size="20" font-weight="bold" font-family="Georgia, serif" text-anchor="middle" fill="#111">Low
                    tide</text><text x="5" y="9"><tspan>a</tspan></text>`,
                { split: true }
            )
        )
        expect(document.layers.map(({ kind }) => kind)).toEqual(['shape', 'text', 'vector'])
        const text = document.layers[1]!
        expect(text).toMatchObject({ text: 'Low tide', fontSize: 40, weight: 700, align: 'center' })
        expect(text).toMatchObject({ typeface: 'serif', color: '#111111' })
    })

    it('ends in little time, whatever the drawing', () => {
        const hostile = [
            '<circle r="9"/>'.repeat(1_999),
            '<circle r="9"/>'.repeat(10_000),
            `${'<g opacity=".5">'.repeat(90)}${'<circle r="9"/>'.repeat(1_900)}${'</g>'.repeat(90)}`,
            `<path d="${'M0 0h9v9z'.repeat(9_000)}"/>`,
            `<path fill-rule="evenodd" d="M0 0${'h9v9'.repeat(9_000)}z"/>`,
            '<g transform="translate(1e300) scale(1e300)"><path d="M0 0h1e300v1e300z"/></g>',
            '<path d="M0 0a0 0 0 0 0 0 0A1e-9 1 0 0 1 5 5C"/><rect width="-1" height="1"/>',
        ]
        const start = performance.now()
        for (const inside of hostile) {
            const { document } = changed(add(inside, { split: true }))
            expect(parseDocument(document)!.layers).toHaveLength(document.layers.length)
            expect(JSON.stringify(document)).not.toContain('null,"y"')
        }
        expect(performance.now() - start).toBeLessThan(3_000)
    })
})

describe('what an SVG writes', () => {
    it('reads paths, even written tight', () => {
        const written = (data: string) => readContours(data)?.map(writeContour) ?? null
        expect(written('m10-5.5l.5.5H0V1zl1 1')).toEqual([
            'M10 -5.5L10.5 -5L0 -5L0 1L10 -5.5Z',
            'M10 -5.5L11 -4.5',
        ])
        expect(written('M0 0 10 0 10 10z')).toEqual(['M0 0L10 0L10 10L0 0Z'])
        expect(written('M0 0q3 3 6 0t6 0')).toEqual(['M0 0C2 2 4 2 6 0C8 -2 10 -2 12 0'])
        // The flags of an arc need no space. Half a turn is two quarters.
        expect(
            readContours('M0 0a5 5 0 0110 0')![0]!.points.map(({ x, y }) => [
                Math.round(x),
                Math.round(y),
            ])
        ).toEqual([
            [0, 0],
            [5, -5],
            [10, 0],
        ])
        for (const wrong of ['L0 0', 'M0', 'M0 0X5', 'M0 0L5', 'M0 0A5 5 0 2 1 9 9'])
            expect(written(wrong)).toBeNull()
    })

    it('reads colors however they are written', () => {
        const read = (text: string) => readColor(text, '#123456')
        expect(
            [
                '#ABC',
                '#abcd',
                'Tomato',
                'rgb(255 0 0 / 50%)',
                'hsla(120,100%,25%,1)',
                'currentColor',
            ].map(read)
        ).toEqual(['#aabbcc', '#aabbccdd', '#ff6347', '#ff000080', '#008000', '#123456'])
        expect(['none', 'rgba(0,0,0,0)'].map(read)).toEqual([null, null])
        expect(['url(#g)', 'context-fill', 'rgb(1,2)'].map(read)).toEqual([
            undefined,
            undefined,
            undefined,
        ])
    })
})
