import { describe, expect, it } from 'bun:test'

import { applyMatrix, colorMatrix, type Adjustments } from './adjustments'
import { createShadow, effectsReach, grainTile, hasEffects, NO_EFFECTS } from './effects'
import { FILTER_NAMES, FILTERS, filterOf } from './filters'
import { createShape, createBlankDocument, parseDocument, scaleLayer } from './image-document'

describe('effects', () => {
    it('are stored with the object, kept within reason, and absent from older documents', () => {
        const shadow = { color: '#00000066', x: 4, y: 9000, blur: -3 }
        const document = {
            ...createBlankDocument(),
            layers: [createShape('rect', '#111111', { shadow, soften: 12, grain: 400 })],
        }
        expect(parseDocument(JSON.parse(JSON.stringify(document)))!.layers[0]).toMatchObject({
            shadow: { color: '#00000066', x: 4, y: 400, blur: 0 },
            soften: 12,
            grain: 100,
        })
        const old = JSON.parse(JSON.stringify(document.layers[0])) as Record<string, unknown>
        for (const name of Object.keys(NO_EFFECTS)) delete old[name]
        expect(parseDocument({ ...document, layers: [old] })!.layers[0]).toMatchObject(NO_EFFECTS)
    })

    it('grow with the object, and reach around it', () => {
        const layer = createShape('rect', '#111111', {
            shadow: { color: '#000000', x: 2, y: 4, blur: 10 },
            soften: 6,
        })
        const scaled = scaleLayer(layer, 2, layer.height, { x: 0, y: 0 })
        expect(scaled).toMatchObject({ shadow: { x: 4, y: 8, blur: 20 }, soften: 12 })
        expect(effectsReach(scaled)).toBeGreaterThan(effectsReach(layer))
        expect(effectsReach(NO_EFFECTS)).toBe(0)
        expect(
            hasEffects({ ...NO_EFFECTS, shadow: createShadow({ width: 1080, height: 1080 }) })
        ).toBe(true)
    })

    it('draws the same balanced grain every time', () => {
        const tile = grainTile()
        const weight = { light: 0, dark: 0 }
        for (let index = 0; index < tile.length; index += 4)
            weight[tile[index] === 255 ? 'light' : 'dark'] += tile[index + 3]!
        // It neither lightens nor darkens what is under it.
        expect(weight.light / weight.dark).toBeCloseTo(1, 1)
        // The phone and the web app draw the same one.
        expect(Bun.hash.crc32(tile)).toBe(2373251195)
    })
})

describe('filters', () => {
    const through = (values: Adjustments, color: [number, number, number]) => {
        const data = new Uint8ClampedArray([...color, 255])
        applyMatrix(data, colorMatrix(values))
        return data
    }

    it('are recognized until a slider moves', () => {
        for (const name of FILTER_NAMES) expect(filterOf({ ...FILTERS[name] })).toBe(name)
        expect(filterOf({ ...FILTERS.noir, warmth: 1 })).toBeNull()
    })

    it('keep a picture readable: no light and dark part ends up alike', () => {
        for (const name of FILTER_NAMES) {
            const [dark] = through(FILTERS[name], [40, 40, 40]) as unknown as [number]
            const [light] = through(FILTERS[name], [215, 215, 215]) as unknown as [number]
            expect(light - dark).toBeGreaterThan(90)
        }
        expect(through(FILTERS.faded, [0, 0, 0])[0]).toBeGreaterThan(20)
        const [r, g, b] = through(FILTERS.mono, [200, 40, 90]) as unknown as [
            number,
            number,
            number,
        ]
        expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(1)
    })
})
