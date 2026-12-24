import { imageDesignPreviewMaxLength } from '@postdot/core'
import { basePhoto, type ImageDocument } from '@postdot/image-model'
import { ImageFormat, Skia } from '@shopify/react-native-skia'
import { File, Paths } from 'expo-file-system'

import type { PickedMediaFile } from '../../lib/api'
import { loadFacesOf } from './fonts'
import type { EditorImages } from './images'
import { paintDocument } from './paint'

/** The document as a file of the phone, at the size of its page. */
export async function renderFile(
    document: ImageDocument,
    images: EditorImages,
    /** The picture it was made from, or the name of its design. */
    source: { readonly picture: string | null } | { readonly design: string },
    jpeg: boolean
): Promise<PickedMediaFile> {
    await Promise.all([images.loadAll(document), loadFacesOf(document.layers)])
    const { width, height } = document.page
    const surface = Skia.Surface.MakeOffscreen(width, height) ?? Skia.Surface.Make(width, height)
    if (surface === null) throw new Error('The picture could not be drawn')
    const canvas = surface.getCanvas()
    canvas.clear(Skia.Color(jpeg ? '#ffffff' : 'transparent'))
    paintDocument(canvas, document, images.get)
    surface.flush()
    const bytes = surface
        .makeImageSnapshot()
        .makeNonTextureImage()
        ?.encodeToBytes(jpeg ? ImageFormat.JPEG : ImageFormat.PNG, 92)
    if (bytes === undefined || bytes.length === 0)
        throw new Error('The picture could not be written')
    const name =
        'design' in source
            ? source.design
            : `${(source.picture ?? 'image').replace(/\.[^.]+$/u, '').replace(/(?:-edited)+$/u, '') || 'image'}-edited`
    const fileName = `${name}.${jpeg ? 'jpg' : 'png'}`
    const file = new File(Paths.cache, `editor-${Date.now()}.${jpeg ? 'jpg' : 'png'}`)
    file.write(bytes)
    return {
        uri: file.uri,
        fileName,
        mimeType: jpeg ? 'image/jpeg' : 'image/png',
        mediaType: 'image',
        size: bytes.length,
    }
}

/** A photo stays a JPEG as long as it covers its page. */
export const savesAsJpeg = (document: ImageDocument, sourceType: string | null): boolean =>
    sourceType === 'image/jpeg' && basePhoto(document) !== null

/** A small picture of a design, in base64, light enough to be kept beside it. */
export function renderPreview(document: ImageDocument, images: EditorImages): string | null {
    const { width, height } = document.page
    for (const edge of [480, 240]) {
        const scale = Math.min(1, edge / Math.max(width, height))
        const surface = Skia.Surface.Make(
            Math.max(1, Math.round(width * scale)),
            Math.max(1, Math.round(height * scale))
        )
        if (surface === null) return null
        const canvas = surface.getCanvas()
        canvas.clear(Skia.Color('#ffffff'))
        canvas.scale(scale, scale)
        paintDocument(canvas, document, images.get)
        surface.flush()
        const written = surface.makeImageSnapshot().encodeToBase64(ImageFormat.JPEG, 80)
        if (written !== '' && written.length <= imageDesignPreviewMaxLength) return written
    }
    return null
}
