import { describe, expect, it } from 'bun:test'

import {
    coverRect,
    createMemeShapeLayer,
    createMemeTextLayer,
    memeDisplayText,
    memeFontStyleForText,
    memeExportSize,
    memeLayerStrokeWidth,
    memeTextPreset,
    parseMemeDocument,
    serializeMemeDocument,
    snapBox,
    wrapTextLines,
    type MemeDocument,
} from './meme-model'

describe('meme export geometry', () => {
    it('covers the canvas from a landscape source', () => {
        const rect = coverRect(1000, 500, 500, 500)
        expect(rect.width).toBe(1000)
        expect(rect.height).toBe(500)
        expect(rect.x).toBe(-250)
        expect(rect.y).toBe(0)
    })

    it('uses the fixed preset sizes and caps the source ratio', () => {
        expect(memeExportSize('square', null)).toEqual({ width: 1080, height: 1080 })
        expect(memeExportSize('portrait', null)).toEqual({ width: 1080, height: 1350 })
        expect(memeExportSize('wide', null)).toEqual({ width: 1920, height: 1080 })
        expect(memeExportSize('story', null)).toEqual({ width: 1080, height: 1920 })
        expect(memeExportSize('source', { width: 800, height: 600 })).toEqual({
            width: 800,
            height: 600,
        })
        const capped = memeExportSize('source', { width: 8000, height: 4000 })
        expect(Math.max(capped.width, capped.height)).toBe(4096)
        expect(capped.width / capped.height).toBeCloseTo(2)
    })
})

describe('meme snapping', () => {
    it('snaps to the canvas center within the threshold', () => {
        const result = snapBox({ x: 46, y: 200, width: 100, height: 40 }, [], {
            width: 200,
            height: 400,
        })
        expect(result.box.x).toBe(50)
        expect(result.verticalGuides).toEqual([100])
        expect(result.horizontalGuides).toEqual([200])
    })

    it('leaves the box alone far from any guide', () => {
        const result = snapBox(
            { x: 30, y: 200, width: 20, height: 40 },
            [{ x: 150, y: 300, width: 40, height: 40 }],
            { width: 200, height: 400 }
        )
        expect(result.box).toEqual({ x: 30, y: 200, width: 20, height: 40 })
        expect(result.verticalGuides).toEqual([])
    })
})

describe('meme text wrapping', () => {
    it('wraps words to the measured width', () => {
        const measure = (value: string) => value.length * 10
        expect(wrapTextLines('one two three', 70, measure)).toEqual(['one two', 'three'])
        expect(wrapTextLines('one\ntwo', 700, measure)).toEqual(['one', 'two'])
    })
})

describe('meme text presets', () => {
    it('applies classic meme styling and optional uppercase', () => {
        const layer = createMemeTextLayer({ text: 'Hello world' })
        const meme = memeTextPreset(layer, 'meme')
        expect(meme.stroke).toBe('#000000')
        expect(meme.fill).toBe('#ffffff')
        expect(memeLayerStrokeWidth(meme)).toBe(9)
        expect(memeDisplayText(meme)).toBe('HELLO WORLD')
        const plain = memeTextPreset(meme, 'plain')
        expect(plain.stroke).toBeNull()
        expect(memeDisplayText(plain)).toBe('Hello world')
    })

    it('keeps Arabic text unchanged by uppercase', () => {
        const layer = createMemeTextLayer({ text: 'مرحبا بالعالم', uppercase: true })
        expect(memeDisplayText(layer)).toBe('مرحبا بالعالم')
    })

    it('asks for the heavy weight when a meme caption is Arabic', () => {
        const arabic = memeTextPreset(createMemeTextLayer({ text: 'مرحبا بالعالم' }), 'meme')
        expect(arabic.face).toBe('meme')
        expect(memeFontStyleForText(arabic)).toBe('900')
        const arabicFace = { ...arabic, face: 'arabic' as const }
        expect(memeFontStyleForText(arabicFace)).toBe('900')
        const latin = memeTextPreset(createMemeTextLayer({ text: 'HELLO' }), 'meme')
        expect(memeFontStyleForText(latin)).toBe('400')
        const plainArabic = memeTextPreset(createMemeTextLayer({ text: 'مرحبا بالعالم' }), 'plain')
        expect(memeFontStyleForText(plainArabic)).toBe('600')
    })
})

describe('meme document persistence', () => {
    it('round-trips a document through serialize and parse', () => {
        const document: MemeDocument = {
            version: 1,
            canvas: { width: 1080, height: 1080 },
            background: { kind: 'asset', assetId: 'asset-1' },
            layers: [
                createMemeTextLayer({ id: 'text-1', text: 'Top text', x: 10, y: 20 }),
                {
                    id: 'image-1',
                    kind: 'image',
                    assetId: 'asset-2',
                    x: 100,
                    y: 100,
                    width: 300,
                    height: 200,
                    rotation: 15,
                },
            ],
        }
        expect(parseMemeDocument(JSON.parse(serializeMemeDocument(document)))).toEqual(document)
    })

    it('round-trips shape layers and rounds fractional text font sizes', () => {
        const shape = createMemeShapeLayer('circle', { id: 'shape-1', x: 50, y: 60 })
        const raw = {
            version: 1,
            canvas: { width: 1080, height: 1080 },
            background: { kind: 'color', color: '#111827' },
            layers: [createMemeTextLayer({ id: 'text-float', fontSize: 326.96092 }), shape],
        }
        const parsed = parseMemeDocument(JSON.parse(JSON.stringify(raw)))
        expect(parsed?.layers).toHaveLength(2)
        expect(parsed?.layers[0]?.kind === 'text' ? parsed.layers[0].fontSize : null).toBe(327)
        expect(parsed?.layers[1]).toEqual(shape)
    })

    it('rejects foreign versions and malformed canvases, drops bad layers', () => {
        expect(parseMemeDocument({ version: 99 })).toBeNull()
        expect(parseMemeDocument({ version: 1, canvas: { width: 0, height: 10 } })).toBeNull()
        const parsed = parseMemeDocument({
            version: 1,
            canvas: { width: 100, height: 100 },
            background: { kind: 'color', color: '#000000' },
            layers: [{ kind: 'text' }, { kind: 'video', id: 'x' }, 'junk'],
        })
        expect(parsed?.layers).toEqual([])
    })
})
