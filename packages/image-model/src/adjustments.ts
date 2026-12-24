/** Tone settings of an image, from -100 to 100 (fade: from 0). Zero leaves the picture alone. */
export interface Adjustments {
    brightness: number
    contrast: number
    saturation: number
    warmth: number
    /** Green to magenta. */
    tint: number
    /** Lifts the blacks, as in an old print. */
    fade: number
}

export const ADJUSTMENTS = [
    'brightness',
    'contrast',
    'saturation',
    'warmth',
    'tint',
    'fade',
] as const
/** Where each setting starts: a picture is faded or not, never the opposite. */
export const adjustmentMin = (name: keyof Adjustments) => (name === 'fade' ? 0 : -100)
export const NO_ADJUSTMENTS: Adjustments = {
    brightness: 0,
    contrast: 0,
    saturation: 0,
    warmth: 0,
    tint: 0,
    fade: 0,
}

export const isAdjusted = (values: Adjustments) => ADJUSTMENTS.some(name => values[name] !== 0)

/** Three rows of `r g b offset`, on channels from 0 to 1. */
export type ColorMatrix = readonly number[]

function multiply(after: ColorMatrix, before: ColorMatrix): ColorMatrix {
    const result: number[] = []
    for (let row = 0; row < 3; row += 1) {
        const at = (index: number) => after[row * 4 + index]!
        for (let column = 0; column < 4; column += 1) {
            let sum = column === 3 ? at(3) : 0
            for (let index = 0; index < 3; index += 1)
                sum += at(index) * before[index * 4 + column]!
            result.push(sum)
        }
    }
    return result
}

const scale = (r: number, g: number, b: number, offset = 0): ColorMatrix => [
    r,
    0,
    0,
    offset,
    0,
    g,
    0,
    offset,
    0,
    0,
    b,
    offset,
]

// How much each channel counts in perceived lightness (Rec. 709).
const [R, G, B] = [0.2126, 0.7152, 0.0722]

/** Every setting is linear, so all of them are one matrix applied once per pixel. */
export function colorMatrix(values: Adjustments): ColorMatrix {
    const warmth = values.warmth / 100
    // Gains around one: warming never lightens or darkens the picture much.
    const warm = scale(1 + warmth * 0.22, 1 + warmth * 0.02, 1 - warmth * 0.22)
    const light = 2 ** (values.brightness / 100)
    const bright = scale(light, light, light)
    const strength = values.contrast >= 0 ? 1 + values.contrast / 80 : 1 + values.contrast / 125
    const contrast = scale(strength, strength, strength, (1 - strength) / 2)
    const s = values.saturation >= 0 ? 1 + values.saturation / 70 : 1 + values.saturation / 100
    const saturation: ColorMatrix = [
        R * (1 - s) + s,
        G * (1 - s),
        B * (1 - s),
        0,
        R * (1 - s),
        G * (1 - s) + s,
        B * (1 - s),
        0,
        R * (1 - s),
        G * (1 - s),
        B * (1 - s) + s,
        0,
    ]
    const tint = values.tint / 100
    const tinted = scale(1 + tint * 0.08, 1 - tint * 0.14, 1 + tint * 0.08)
    const fade = Math.max(0, values.fade) / 100
    const faded = scale(1 - fade * 0.32, 1 - fade * 0.32, 1 - fade * 0.32, fade * 0.24)
    // The tone comes after the saturation, so that a picture without color can be tinted.
    return [faded, tinted, saturation, contrast, bright, warm].reduce(multiply)
}

/** The matrix applied to pixels, where no GPU does it. */
export function applyMatrix(data: Uint8ClampedArray, matrix: ColorMatrix) {
    for (let index = 0; index < data.length; index += 4) {
        const r = data[index]!
        const g = data[index + 1]!
        const b = data[index + 2]!
        for (let row = 0; row < 3; row += 1) {
            const at = row * 4
            data[index + row] =
                r * matrix[at]! + g * matrix[at + 1]! + b * matrix[at + 2]! + 255 * matrix[at + 3]!
        }
    }
}
