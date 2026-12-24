/** What drawing needs from where it runs: Studio gives the browser's, the server its own. */
export interface PaintPlatform {
    /** A canvas of this size, in whole pixels. */
    readonly createCanvas: (width: number, height: number) => HTMLCanvasElement
    readonly createImageData: (
        pixels: Uint8ClampedArray<ArrayBuffer>,
        width: number,
        height: number
    ) => ImageData
    /** The families a typeface of the editor is drawn with, as CSS writes them. */
    readonly fontStack: (typeface: string) => string
}

let platform: PaintPlatform | null = null

export function setPaintPlatform(next: PaintPlatform) {
    platform = next
}

export function paintPlatform(): PaintPlatform {
    if (platform === null) throw new Error('Nothing was given to draw with')
    return platform
}

export const newCanvas = (width: number, height: number): HTMLCanvasElement =>
    paintPlatform().createCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)))
