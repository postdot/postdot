import { mainColors } from '@postdot/image-model'

/** The main colors of a picture, to offer for what is put over it. */
export function imagePalette(image: CanvasImageSource): string[] {
    const canvas = document.createElement('canvas')
    canvas.width = 48
    canvas.height = 48
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (ctx === null) return []
    ctx.drawImage(image, 0, 0, 48, 48)
    return mainColors(ctx.getImageData(0, 0, 48, 48).data)
}
