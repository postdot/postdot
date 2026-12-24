import { cleanSvg, type CleanSvg } from '@postdot/image-model'

/** What the media library keeps as it is. */
const STORED = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
/** Drawn as a picture, a drawing gets this many pixels on its long side. */
const DRAWN_EDGE = 2048

const isDrawing = (file: File) =>
    file.type === 'image/svg+xml' || (file.type === '' && /\.svg$/iu.test(file.name))

export const isPicture = (file: File) => file.type.startsWith('image/') || isDrawing(file)

async function redraw(file: File): Promise<File> {
    const url = URL.createObjectURL(
        isDrawing(file) ? file.slice(0, file.size, 'image/svg+xml') : file
    )
    try {
        const image = new Image()
        image.src = url
        await image.decode()
        const long = Math.max(image.naturalWidth, image.naturalHeight)
        if (long === 0) throw new Error('The picture has no size')
        const scale = isDrawing(file) ? DRAWN_EDGE / long : 1
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
        canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
        const blob = await new Promise<Blob | null>(resolve => {
            canvas.toBlob(resolve, 'image/webp', 0.95)
        })
        if (blob === null) throw new Error('The picture could not be redrawn')
        // Safari writes no WebP and answers with a PNG.
        const extension = blob.type === 'image/webp' ? 'webp' : 'png'
        const name = file.name.replace(/\.[^.]+$/u, '') || 'image'
        return new File([blob], `${name}.${extension}`, { type: blob.type })
    } finally {
        URL.revokeObjectURL(url)
    }
}

/**
 * What a file becomes in a design. A drawing stays one, sharp at any size, unless it holds
 * something a design does not keep: then it becomes a picture of itself. A picture in a format
 * the library does not store, such as AVIF, is written again in one it does.
 */
export async function readPicture(file: File): Promise<File | CleanSvg> {
    if (isDrawing(file)) return cleanSvg(await file.text()) ?? redraw(file)
    return STORED.includes(file.type) ? file : redraw(file)
}
