import {
    colorMatrix,
    type ImageDocument,
    type ImageLayer,
    type VectorLayer,
    isAdjusted,
    type Layer,
    type Size,
} from '@postdot/image-model'
import { newCanvas } from '@postdot/image-paint'
import { useEffect, useMemo, useReducer } from 'react'

import { adjustPixels } from './adjust-pixels'

/** The address of what a layer shows: a drawing is its own. */
export const sourceOf = (layer: ImageLayer | VectorLayer): string =>
    layer.kind === 'image'
        ? layer.assetId
        : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(layer.svg)}`

const shows = (layer: Layer): layer is ImageLayer | VectorLayer =>
    layer.kind === 'image' || layer.kind === 'vector'

export type Drawable = CanvasImageSource & Size

/** On screen, adjusted pictures are worked out at this size; the saved file uses them whole. */
const PREVIEW_EDGE = 2048

function decodeImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const image = new Image()
        image.crossOrigin = 'anonymous'
        image.onload = () => resolve(image)
        image.onerror = () => reject(new Error('The image could not be decoded'))
        image.src = url
    })
}

/**
 * The pictures of a document. Local files stay in the browser until the document is
 * saved: until then their object URL stands for the asset id.
 */
export class LayerImages {
    private readonly decoding = new Map<string, Promise<HTMLImageElement>>()
    private readonly decoded = new Map<string, HTMLImageElement>()
    private readonly files = new Map<string, File>()
    private readonly uploaded = new Map<string, string>()
    private readonly previews = new Map<string, HTMLCanvasElement>()
    private readonly adjusted = new Map<string, { key: string; canvas: HTMLCanvasElement }>()
    private listener: () => void = () => undefined

    constructor(private readonly assetUrl: (assetId: string) => string) {}

    onChange(listener: () => void) {
        this.listener = listener
    }

    addFile(file: File): string {
        const url = URL.createObjectURL(file)
        this.files.set(url, file)
        return url
    }

    urlFor(assetId: string): string {
        return this.files.has(assetId) || assetId.startsWith('data:')
            ? assetId
            : this.assetUrl(assetId)
    }

    load(assetId: string): Promise<HTMLImageElement> {
        const known = this.decoding.get(assetId)
        if (known) return known
        const loading = decodeImage(this.urlFor(assetId))
        this.decoding.set(assetId, loading)
        loading.then(
            image => {
                this.decoded.set(assetId, image)
                this.listener()
            },
            () => this.decoding.delete(assetId)
        )
        return loading
    }

    get(assetId: string): HTMLImageElement | null {
        return this.decoded.get(assetId) ?? null
    }

    /** The picture with its adjustments: light enough to follow a slider on screen. */
    preview = (layer: ImageLayer | VectorLayer): Drawable | null => {
        const image = this.get(sourceOf(layer))
        if (image === null || layer.kind === 'vector' || !isAdjusted(layer.adjustments))
            return image
        const key = JSON.stringify([layer.assetId, layer.adjustments])
        const known = this.adjusted.get(layer.id)
        if (known?.key === key) return known.canvas
        let source = this.previews.get(layer.assetId)
        if (source === undefined) {
            source = copy(image, Math.min(1, PREVIEW_EDGE / Math.max(image.width, image.height)))
            this.previews.set(layer.assetId, source)
        }
        const reuse = known?.canvas.width === source.width && known.canvas.height === source.height
        const canvas = reuse ? known.canvas : newCanvas(source.width, source.height)
        adjustPixels(source, colorMatrix(layer.adjustments), canvas)
        this.adjusted.set(layer.id, { key, canvas })
        return canvas
    }

    /** The same at the size of the original, for the saved file. */
    full = (layer: ImageLayer | VectorLayer): Drawable | null => {
        const image = this.get(sourceOf(layer))
        if (image === null || layer.kind === 'vector' || !isAdjusted(layer.adjustments))
            return image
        const source = copy(image, 1)
        const canvas = newCanvas(source.width, source.height)
        adjustPixels(source, colorMatrix(layer.adjustments), canvas)
        return canvas
    }

    loadAll(document: ImageDocument): Promise<unknown> {
        return Promise.all(
            document.layers.map(layer => (shows(layer) ? this.load(sourceOf(layer)) : null))
        )
    }

    /** The document with its local files stored, once each, as project media. */
    async persist(
        document: ImageDocument,
        upload: (file: File) => Promise<string>
    ): Promise<ImageDocument> {
        const layers = []
        for (const layer of document.layers) {
            const file = layer.kind === 'image' ? this.files.get(layer.assetId) : undefined
            if (layer.kind !== 'image' || !file) {
                layers.push(layer)
                continue
            }
            let assetId = this.uploaded.get(layer.assetId)
            if (assetId === undefined) {
                assetId = await upload(file)
                this.uploaded.set(layer.assetId, assetId)
            }
            layers.push({ ...layer, assetId })
        }
        return { ...document, layers }
    }
}

function copy(image: HTMLImageElement, scale: number): HTMLCanvasElement {
    const canvas = newCanvas(image.width * scale, image.height * scale)
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas
}

/** Loads what the document shows and re-renders as pictures arrive. */
export function useLayerImages(images: LayerImages, document: ImageDocument) {
    const [version, changed] = useReducer((count: number) => count + 1, 0)
    useEffect(() => {
        images.onChange(changed)
        return () => images.onChange(() => undefined)
    }, [images])
    const wanted = useMemo(
        () => new Set(document.layers.flatMap(layer => (shows(layer) ? [sourceOf(layer)] : []))),
        [document.layers]
    )
    useEffect(() => {
        for (const assetId of wanted) images.load(assetId).catch(() => undefined)
    }, [images, wanted])
    return version
}
