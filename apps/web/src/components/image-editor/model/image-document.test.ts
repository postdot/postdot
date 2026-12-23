import { describe, expect, it } from 'bun:test'

import { openCrop, resizeFrame, straighten } from './crop'
import {
    basePhoto,
    createBlankDocument,
    createImage,
    createPhotoDocument,
    createShape,
    createText,
    applyCrop,
    createBlur,
    moveToIndex,
    parseDocument,
    refitPhoto,
    reorder,
    resizePage,
    type ImageDocument,
    type Layer,
} from './image-document'

const heightOf = (layer: Layer) => (layer.kind === 'text' ? layer.fontSize : layer.height)
const ids = (document: ImageDocument) => document.layers.map(layer => layer.id)
const withLayers = (document: ImageDocument, ...layers: Layer[]): ImageDocument => ({
    ...document,
    layers: [...document.layers, ...layers],
})

describe('stored documents', () => {
    it('reads back what it wrote, crop included', () => {
        const document = withLayers(
            createPhotoDocument('photo-asset', { width: 1200, height: 675 }),
            createText({
                text: 'Hello',
                color: '#ff000080',
                outline: { color: '#000000', width: 4 },
            }),
            createShape('arrow', '#2563eb', { rotation: 30 }),
            createBlur({ width: 1200, height: 675 }),
            createImage(
                'sticker',
                { width: 100, height: 50 },
                {
                    crop: { x: 0.5, y: 0.4, width: 0.5, height: 0.5, angle: -12, flip: true },
                    adjustments: { brightness: 10, contrast: -5, saturation: 40, warmth: 0 },
                }
            )
        )
        expect(parseDocument(JSON.parse(JSON.stringify(document)))).toEqual(document)
    })

    it('opens a version 1 composition as the same picture', () => {
        const document = parseDocument({
            version: 1,
            canvas: { width: 1080, height: 1080 },
            background: { kind: 'asset', assetId: 'photo-asset' },
            layers: [
                {
                    id: 'caption',
                    kind: 'text',
                    x: 10,
                    y: 20,
                    width: 600,
                    rotation: 0,
                    text: 'TOP',
                    fontSize: 80,
                    face: 'meme',
                    fontStyle: '400',
                    align: 'center',
                    fill: '#ffffff',
                    stroke: '#000000',
                    uppercase: true,
                    background: null,
                },
                {
                    id: 'dot',
                    kind: 'shape',
                    shape: 'circle',
                    width: 50,
                    height: 50,
                    fill: '#ef4444',
                },
            ],
        })!
        expect(document.layers).toMatchObject([
            { kind: 'image', assetId: 'photo-asset', locked: true },
            {
                id: 'caption',
                typeface: 'poster',
                weight: 400,
                width: 600,
                autoWidth: false,
                color: '#ffffff',
                outline: { color: '#000000', width: 10 },
            },
            { id: 'dot', shape: 'ellipse', fill: '#ef4444' },
        ])
        // The photo covered a square page: it keeps its own proportions there.
        const photo = basePhoto(refitPhoto(document, { width: 1600, height: 900 }))!
        expect(photo.width / photo.height).toBeCloseTo(16 / 9, 5)
        expect(photo).toMatchObject({ y: 0, height: 1080 })
    })

    it('refuses foreign versions and drops layers it cannot draw', () => {
        expect(parseDocument({ version: 9, page: { width: 10, height: 10 } })).toBeNull()
        expect(parseDocument({ version: 2, page: { width: 0, height: 10 } })).toBeNull()
        const document = parseDocument({
            ...createBlankDocument(),
            layers: [{ kind: 'image', id: 'no-asset' }, { kind: 'video', id: 'x' }, null],
        })
        expect(document?.layers).toEqual([])
    })
})

describe('page size', () => {
    it('covers the new page with the photo and never stretches anything', () => {
        const start = withLayers(
            createPhotoDocument('photo', { width: 1200, height: 600 }),
            createShape('ellipse', '#000000', { x: 550, y: 250, width: 100, height: 100 })
        )
        const next = resizePage(start, { width: 600, height: 600 }, heightOf)
        type Box = Layer & { height: number }
        const [photo, circle] = next.layers as [Box, Box]
        expect(photo.width / photo.height).toBeCloseTo(2, 5)
        expect(basePhoto(next)).not.toBeNull()
        expect(circle.width).toBeCloseTo(circle.height, 5)
        // It was in the middle of the page and still is.
        expect(circle.x + circle.width / 2).toBeCloseTo(300, 5)
        expect(circle.y + circle.height / 2).toBeCloseTo(300, 5)
    })

    it('makes the page follow a crop of the photo, with objects over the same spot', () => {
        const image = { width: 1200, height: 600 }
        const start = withLayers(
            createPhotoDocument('photo', image),
            createShape('ellipse', '#000000', { x: 700, y: 200, width: 100, height: 100 })
        )
        const photo = start.layers[0]! as Layer & { height: number }
        const state = resizeFrame(
            openCrop(photo, null, image),
            image,
            'left',
            { x: 500, y: 300 },
            false
        )
        const next = applyCrop(start, photo.id, state, image, heightOf)
        expect(next.page).toMatchObject({ width: 700, height: 600 })
        expect(basePhoto(next)).toMatchObject({ x: 0, y: 0, width: 700, height: 600 })
        expect(next.layers[1]).toMatchObject({ x: 200, y: 200, width: 100 })
    })

    it('keeps a photo at its own resolution when it is straightened', () => {
        const image = { width: 1200, height: 600 }
        const start = createPhotoDocument('photo', image)
        const photo = start.layers[0]! as Layer & { height: number }
        const state = straighten(openCrop(photo, null, image), image, 10)
        const { page } = applyCrop(start, photo.id, state, image, heightOf)
        expect(page.width).toBe(Math.round(state.frame.width))
        expect(page.width).toBeLessThan(1200)
    })

    it('leaves the page alone when another image is cropped', () => {
        const image = { width: 400, height: 200 }
        const start = withLayers(
            createPhotoDocument('photo', { width: 1200, height: 600 }),
            createImage('sticker', { width: 200, height: 100 }, { x: 100, y: 100 })
        )
        const sticker = start.layers[1]! as Layer & { height: number }
        const state = resizeFrame(
            openCrop(sticker, null, image),
            image,
            'right',
            { x: 200, y: 150 },
            false
        )
        const next = applyCrop(start, sticker.id, state, image, heightOf)
        expect(next.page).toEqual(start.page)
        expect(next.layers[1]).toMatchObject({ x: 100, y: 100, width: 100, height: 100 })
    })
})

describe('stacking', () => {
    const [a, b, c] = ['a', 'b', 'c'].map(id => createText({ id })) as [Layer, Layer, Layer]
    const document = withLayers(createPhotoDocument('photo', { width: 100, height: 100 }), a, b, c)
    const photo = document.layers[0]!.id

    it('moves objects while the photo stays underneath', () => {
        const move = (id: string, to: Parameters<typeof reorder>[2]) =>
            ids(reorder(document, new Set([id]), to))
        expect(move('a', 'front')).toEqual([photo, 'b', 'c', 'a'])
        expect(move('c', 'back')).toEqual([photo, 'c', 'a', 'b'])
        expect(move('a', 'forward')).toEqual([photo, 'b', 'a', 'c'])
        expect(move('a', 'backward')).toEqual([photo, 'a', 'b', 'c'])
        expect(ids(moveToIndex(document, 'c', 0))).toEqual([photo, 'c', 'a', 'b'])
        expect(ids(moveToIndex(document, photo, 3))).toEqual(ids(document))
    })

    it('keeps the order of several objects moved together', () => {
        expect(ids(reorder(document, new Set(['a', 'b']), 'forward'))).toEqual([
            photo,
            'c',
            'a',
            'b',
        ])
    })
})
