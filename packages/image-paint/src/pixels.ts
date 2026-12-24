import { applyMatrix, type ColorMatrix } from '@postdot/image-model'

/** `source` with the matrix applied, drawn into `target`, one pixel after another. */
export function adjustEachPixel(
    source: HTMLCanvasElement,
    matrix: ColorMatrix,
    target: HTMLCanvasElement
) {
    const ctx = target.getContext('2d')!
    ctx.clearRect(0, 0, target.width, target.height)
    ctx.drawImage(source, 0, 0)
    const pixels = ctx.getImageData(0, 0, target.width, target.height)
    applyMatrix(pixels.data, matrix)
    ctx.putImageData(pixels, 0, 0)
}
