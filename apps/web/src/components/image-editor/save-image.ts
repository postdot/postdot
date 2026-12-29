import { imageDesignPreviewMaxLength } from '@postdot/core'
import { savesAsJpeg, type ImageDocument } from '@postdot/image-model'
import { paintDocument } from '@postdot/image-paint'

import type { MediaReference } from '@/lib/api'

import type { LayerImages } from './canvas/layer-images'
import { forgetLayouts, loadFont } from './model/text-layout'

export type SaveFormat = 'image/png' | 'image/jpeg'

/** Photos stay JPEG unless something in them needs transparency. */
export function defaultFormat(asset: MediaReference | null, doc: ImageDocument): SaveFormat {
    const type = asset?.representations.find(entry => entry.kind === 'original')
    return savesAsJpeg(doc, type?.detectedContentType ?? type?.declaredContentType ?? null)
        ? 'image/jpeg'
        : 'image/png'
}

/** The document as a file, at the size of its page. */
export async function renderFile(
    doc: ImageDocument,
    images: LayerImages,
    /** The picture it was made from, or the name of its design. */
    source: { readonly picture: string } | { readonly design: string },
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
    const name =
        'design' in source
            ? source.design
            : `${source.picture.replace(/\.[^.]+$/u, '').replace(/(?:-edited)+$/u, '') || 'image'}-edited`
    const extension = format === 'image/jpeg' ? 'jpg' : 'png'
    return new File([blob], `${name}.${extension}`, { type: format })
}

const PREVIEW_EDGE = 480

/** A small picture of a design, in base64, light enough to be kept beside it. */
export async function renderPreview(
    doc: ImageDocument,
    images: LayerImages
): Promise<string | null> {
    const { width, height } = doc.page
    for (const edge of [PREVIEW_EDGE, PREVIEW_EDGE / 2]) {
        const scale = Math.min(1, edge / Math.max(width, height))
        const output = document.createElement('canvas')
        output.width = Math.max(1, Math.round(width * scale))
        output.height = Math.max(1, Math.round(height * scale))
        const ctx = output.getContext('2d')!
        ctx.scale(output.width / width, output.height / height)
        paintDocument(ctx, doc, images.full)
        for (const quality of [0.85, 0.6]) {
            // Safari writes no WebP: it answers with a PNG, which may be too heavy.
            const written = output.toDataURL('image/webp', quality).split(',')[1] ?? ''
            if (written !== '' && written.length <= imageDesignPreviewMaxLength) return written
        }
    }
    return null
}
