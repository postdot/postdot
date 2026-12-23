import { createCropper, serialize, type CropValue } from '@zriz/core'
import { exportImage, loadImage } from '@zriz/core/dom'
import { useEffect, useMemo, useReducer } from 'react'

import type { ImageDocument, ImageLayer, Size } from './image-document'

type Drawable = (HTMLImageElement | ImageBitmap) & Size

export function decodeImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const image = new Image()
        image.crossOrigin = 'anonymous'
        image.onload = () => resolve(image)
        image.onerror = () => reject(new Error('The image could not be decoded'))
        image.src = url
    })
}

async function renderCrop(url: string, crop: CropValue): Promise<ImageBitmap> {
    const source = await loadImage(url)
    const cropper = createCropper({
        image: { width: source.width, height: source.height },
        value: crop,
    })
    try {
        // JPEG has no alpha to lose and encodes several times faster than PNG.
        const { blob } = await exportImage(
            cropper,
            source,
            source.mime === 'image/jpeg'
                ? { type: 'image/jpeg', quality: 0.97 }
                : { type: 'image/png' }
        )
        return await createImageBitmap(blob)
    } finally {
        cropper.destroy()
    }
}

/**
 * Decoded pixels for the image layers, cropped. Local files stay in the browser
 * until the document is saved; `urlFor` maps an asset or a local file to its URL.
 */
export class LayerImages {
    private readonly entries = new Map<string, { promise: Promise<Drawable>; image?: Drawable }>()
    private readonly files = new Map<string, File>()
    private readonly uploaded = new Map<string, string>()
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
        return this.files.has(assetId) ? assetId : this.assetUrl(assetId)
    }

    load(assetId: string, crop: CropValue | null): Promise<Drawable> {
        const key = `${assetId} ${crop ? serialize(crop) : ''}`
        const known = this.entries.get(key)
        if (known) return known.promise
        const url = this.urlFor(assetId)
        const promise: Promise<Drawable> = crop ? renderCrop(url, crop) : decodeImage(url)
        const entry: { promise: Promise<Drawable>; image?: Drawable } = { promise }
        this.entries.set(key, entry)
        promise.then(
            image => {
                entry.image = image
                this.listener()
            },
            () => this.entries.delete(key)
        )
        return promise
    }

    get(layer: ImageLayer): Drawable | null {
        const key = `${layer.assetId} ${layer.crop ? serialize(layer.crop) : ''}`
        return this.entries.get(key)?.image ?? null
    }

    loadAll(document: ImageDocument): Promise<unknown> {
        return Promise.all(
            document.layers.map(layer =>
                layer.kind === 'image' ? this.load(layer.assetId, layer.crop) : null
            )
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

    dispose() {
        for (const url of this.files.keys()) URL.revokeObjectURL(url)
    }
}

/** Loads what the document shows and re-renders as pixels arrive. */
export function useLayerImages(images: LayerImages, document: ImageDocument) {
    const [version, changed] = useReducer((count: number) => count + 1, 0)
    useEffect(() => {
        images.onChange(changed)
        return () => images.onChange(() => undefined)
    }, [images])
    const wanted = useMemo(
        () =>
            document.layers
                .filter(layer => layer.kind === 'image')
                .map(({ assetId, crop }) => ({ assetId, crop })),
        [document.layers]
    )
    useEffect(() => {
        for (const { assetId, crop } of wanted) images.load(assetId, crop).catch(() => undefined)
    }, [images, wanted])
    return version
}
