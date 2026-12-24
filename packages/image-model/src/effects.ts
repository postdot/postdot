/** What is laid over a finished object: it never changes the object itself. */
export interface Shadow {
    color: string
    x: number
    y: number
    blur: number
}

export interface Effects {
    /** Cast on what is under the object, always in the direction of the page. */
    shadow: Shadow | null
    /** Out of focus, in page pixels. */
    soften: number
    /** Film grain, from 0 to 100. */
    grain: number
}

export const NO_EFFECTS: Effects = { shadow: null, soften: 0, grain: 0 }
export const MAX_SHADOW = 400
export const MAX_SOFTEN = 200

export const hasEffects = ({ shadow, soften, grain }: Effects) =>
    shadow !== null || soften > 0 || grain > 0

/** A shadow that shows at any size of page. */
export function createShadow(page: { readonly width: number; readonly height: number }): Shadow {
    const unit = Math.max(2, Math.round(Math.max(page.width, page.height) / 120))
    return { color: '#00000066', x: 0, y: unit, blur: unit * 3 }
}

export function scaleEffects({ shadow, soften, grain }: Effects, scale: number): Effects {
    return {
        shadow: shadow && {
            ...shadow,
            x: shadow.x * scale,
            y: shadow.y * scale,
            blur: shadow.blur * scale,
        },
        soften: soften * scale,
        grain,
    }
}

/** How far the effects of an object reach around it. */
export function effectsReach({ shadow, soften }: Effects): number {
    const cast =
        shadow === null ? 0 : Math.max(Math.abs(shadow.x), Math.abs(shadow.y)) + shadow.blur * 1.5
    return Math.ceil(cast + soften * 1.5)
}

export const GRAIN_TILE = 256
/** The share of the grain that shows at 100. */
export const GRAIN_STRENGTH = 0.55

let tile: Uint8ClampedArray<ArrayBuffer> | null = null

/**
 * A square of grain to repeat: light and dark specks, transparent in between. Always the same
 * one, so that a picture looks alike on every screen and in its file.
 */
export function grainTile(): Uint8ClampedArray<ArrayBuffer> {
    if (tile !== null) return tile
    tile = new Uint8ClampedArray(GRAIN_TILE * GRAIN_TILE * 4)
    let seed = 0x2f6e2b1
    const random = () => {
        seed = (seed + 0x6d2b79f5) | 0
        let value = Math.imul(seed ^ (seed >>> 15), 1 | seed)
        value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296
    }
    for (let index = 0; index < tile.length; index += 4) {
        // Two draws lean to the middle: most specks are faint, as in film.
        const speck = random() + random() - 1
        const shade = speck > 0 ? 255 : 0
        tile[index] = tile[index + 1] = tile[index + 2] = shade
        tile[index + 3] = Math.abs(speck) * 255
    }
    return tile
}

/** Page pixels per speck: grain keeps its look on a large page. */
export const grainSize = (page: { readonly width: number; readonly height: number }) =>
    Math.max(1, Math.max(page.width, page.height) / 1200)
