/** An SVG has its texts as outlines, so that it looks the same without the fonts. */
export type RenderFormat = 'png' | 'jpeg' | 'webp' | 'svg'

export interface RenderRequest {
    /** The document of a design, as JSON. */
    readonly document: string
    /** The bytes of its pictures, by asset id. */
    readonly images: readonly (readonly [assetId: string, bytes: Uint8Array])[]
    readonly format: RenderFormat
    /** The longest side of the result; the page itself when left out. */
    readonly edge?: number
}

/** Where a layer stands once its text is laid out. */
export interface LayerBox {
    readonly id: string
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
}

export interface Rendered {
    readonly bytes: Uint8Array
    readonly width: number
    readonly height: number
    readonly boxes: readonly LayerBox[]
}

export interface MeasureRequest {
    readonly document: string
}

export interface Measured {
    /** The document with every automatic text box fitted to its text. */
    readonly document: string
    readonly boxes: readonly LayerBox[]
}

export type Job =
    | { readonly id: number; readonly kind: 'render'; readonly request: RenderRequest }
    | { readonly id: number; readonly kind: 'measure'; readonly request: MeasureRequest }

export type Answer =
    | { readonly id: number; readonly ok: true; readonly result: Rendered | Measured }
    | { readonly id: number; readonly ok: false; readonly message: string }
