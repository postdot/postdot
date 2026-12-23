import type { MediaReference } from '@/lib/api'

import type { LayerImages } from './canvas/layer-images'
import { paintDocument } from './canvas/paint'
import type { ImageDocument } from './model/image-document'
import { forgetLayouts, loadFont } from './model/text-layout'

export type SaveFormat = 'image/png' | 'image/jpeg'

/** Photos stay JPEG unless something in them needs transparency. */
export function defaultFormat(asset: MediaReference | null): SaveFormat {
    const type = asset?.representations.find(entry => entry.family === 'image')
    return (type?.detectedContentType ?? type?.declaredContentType) === 'image/jpeg'
        ? 'image/jpeg'
        : 'image/png'
}

/** The document as a file, at the size of its page. */
export async function renderFile(
    doc: ImageDocument,
    images: LayerImages,
    source: string | undefined,
    format: SaveFormat
): Promise<File> {
    await Promise.all([
        images.loadAll(doc),
        ...doc.layers.map(layer => (layer.kind === 'text' ? loadFont(layer) : null)),
    ])
    // Widths measured before a face arrived would wrap differently from the final text.
    forgetLayouts()
    const output = document.createElement('canvas')
    output.width = doc.page.width
    output.height = doc.page.height
    const ctx = output.getContext('2d')!
    if (format === 'image/jpeg') {
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, output.width, output.height)
    }
    paintDocument(ctx, doc, images.full)
    const blob = await new Promise<Blob | null>(resolve => {
        output.toBlob(resolve, format, 0.92)
    })
    if (blob === null) throw new Error('The canvas could not be exported')
    const name = (source ?? 'image').replace(/\.[^.]+$/u, '').replace(/(?:-edited)+$/u, '')
    const extension = format === 'image/jpeg' ? 'jpg' : 'png'
    return new File([blob], `${name || 'image'}-edited.${extension}`, { type: format })
}
