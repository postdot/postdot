import { join } from 'node:path'

import {
    createCanvas,
    GlobalFonts,
    ImageData,
    loadImage,
    SvgExportFlag,
    type Canvas,
} from '@napi-rs/canvas'
import {
    colorMatrix,
    isAdjusted,
    parseDocument,
    type ImageDocument,
    type ImageLayer,
    type Size,
    type VectorLayer,
} from '@postdot/image-model'
import {
    adjustEachPixel,
    fitText,
    layerHeight,
    newCanvas,
    paintDocument,
    setPaintPlatform,
} from '@postdot/image-paint'

import type { FontManifest } from './fonts'
import type { LayerBox, Measured, MeasureRequest, Rendered, RenderRequest } from './protocol'

type Picture = CanvasImageSource & Size

/** Tells the painter how to make canvases and write letters here. Called once. */
export function prepare({ faces, stacks }: FontManifest, directory = '/') {
    // Without its weight, the last face of a family would be used for all of them.
    for (const { file, family, weight } of faces)
        GlobalFonts.registerFromPath(file.startsWith('/') ? file : join(directory, file), family, {
            weight,
        })
    const css = new Map(
        Object.entries(stacks).map(([typeface, families]) => [
            typeface,
            [...families.map(name => `'${name}'`), 'sans-serif'].join(', '),
        ])
    )
    setPaintPlatform({
        createCanvas: (width, height) =>
            createCanvas(width, height) as unknown as HTMLCanvasElement,
        createImageData: (pixels, width, height) =>
            new ImageData(pixels, width, height) as unknown as globalThis.ImageData,
        fontStack: typeface => css.get(typeface) ?? css.get('grotesk') ?? 'sans-serif',
    })
}

function readDocument(json: string): ImageDocument {
    const document = parseDocument(JSON.parse(json))
    if (document === null) throw new Error('The design is not readable')
    return {
        ...document,
        layers: document.layers.map(layer => (layer.kind === 'text' ? fitText(layer) : layer)),
    }
}

const boxesOf = (document: ImageDocument): LayerBox[] =>
    document.layers.map(layer => ({
        id: layer.id,
        x: layer.x,
        y: layer.y,
        width: layer.width,
        height: layerHeight(layer),
    }))

export function measure({ document: json }: MeasureRequest): Measured {
    const document = readDocument(json)
    return { document: JSON.stringify(document), boxes: boxesOf(document) }
}

export async function render(request: RenderRequest): Promise<Rendered> {
    const document = readDocument(request.document)
    const { page } = document
    const files = new Map(request.images)
    const originals = new Map<string, Picture>()
    const pictures = new Map<string, Picture>()
    const original = async (key: string, bytes: Uint8Array) => {
        const known = originals.get(key)
        if (known !== undefined) return known
        const picture = (await loadImage(bytes)) as unknown as Picture
        originals.set(key, picture)
        return picture
    }
    const pictureOf = async (layer: ImageLayer | VectorLayer): Promise<Picture> => {
        if (layer.kind === 'vector') return original(layer.svg, Buffer.from(layer.svg))
        const bytes = files.get(layer.assetId)
        if (bytes === undefined) throw new Error('A picture of the design is missing')
        const picture = await original(layer.assetId, bytes)
        if (!isAdjusted(layer.adjustments)) return picture
        const source = newCanvas(picture.width, picture.height)
        source.getContext('2d')!.drawImage(picture, 0, 0)
        const adjusted = newCanvas(picture.width, picture.height)
        adjustEachPixel(source, colorMatrix(layer.adjustments), adjusted)
        return adjusted
    }
    for (const layer of document.layers)
        if (!layer.hidden && (layer.kind === 'image' || layer.kind === 'vector'))
            pictures.set(layer.id, await pictureOf(layer))

    const pictureFor = (layer: { readonly id: string }) => pictures.get(layer.id) ?? null
    if (request.format === 'svg') {
        const drawing = createCanvas(page.width, page.height, SvgExportFlag.ConvertTextToPaths)
        const context = drawing.getContext('2d') as unknown as CanvasRenderingContext2D
        paintDocument(context, document, pictureFor)
        return {
            bytes: new Uint8Array(drawing.getContent()),
            width: page.width,
            height: page.height,
            boxes: boxesOf(document),
        }
    }
    const scale = Math.min(1, (request.edge ?? Infinity) / Math.max(page.width, page.height))
    const output = newCanvas(page.width * scale, page.height * scale)
    const ctx = output.getContext('2d')!
    if (request.format === 'jpeg') {
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, output.width, output.height)
    }
    ctx.scale(output.width / page.width, output.height / page.height)
    paintDocument(ctx, document, pictureFor)
    const canvas = output as unknown as Canvas
    const bytes =
        request.format === 'png'
            ? await canvas.encode('png')
            : await canvas.encode(request.format, request.format === 'jpeg' ? 92 : 85)
    return { bytes, width: output.width, height: output.height, boxes: boxesOf(document) }
}
