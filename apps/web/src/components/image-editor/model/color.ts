export interface Hsv {
    /** Degrees, 0 to 360. */
    h: number
    s: number
    v: number
    a: number
}

const clamp = (value: number) => Math.min(1, Math.max(0, value))
const byte = (value: number) =>
    Math.round(clamp(value) * 255)
        .toString(16)
        .padStart(2, '0')

export function hexToHsv(hex: string): Hsv {
    const [r = 0, g = 0, b = 0, a = 1] = [1, 3, 5, 7]
        .filter(index => index < hex.length)
        .map(index => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
    const max = Math.max(r, g, b)
    const range = max - Math.min(r, g, b)
    let h = 0
    if (range > 0) {
        if (max === r) h = ((g - b) / range) % 6
        else if (max === g) h = (b - r) / range + 2
        else h = (r - g) / range + 4
    }
    return { h: (h * 60 + 360) % 360, s: max === 0 ? 0 : range / max, v: max, a }
}

/** `#rrggbb`, with the alpha pair only when the color is not opaque. */
export function hsvToHex({ h, s, v, a }: Hsv): string {
    const channel = (offset: number) => {
        const k = (offset + h / 60) % 6
        return byte(v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))
    }
    const alpha = byte(a)
    return `#${channel(5)}${channel(3)}${channel(1)}${alpha === 'ff' ? '' : alpha}`
}

/** Accepts what people paste: `fff`, `#FFF`, `2457d6`, `#2457D680`. */
export function parseHex(input: string): string | null {
    const value = input.trim().replace(/^#/u, '').toLowerCase()
    if (!/^[\da-f]+$/u.test(value)) return null
    if (value.length === 3) return `#${[...value].map(digit => digit + digit).join('')}`
    if (value.length === 8 && value.endsWith('ff')) return `#${value.slice(0, 6)}`
    return value.length === 6 || value.length === 8 ? `#${value}` : null
}

export const opaque = (hex: string) => hex.slice(0, 7)

/** The main colors of an image: a small copy, counted in coarse bins. */
export function imagePalette(image: CanvasImageSource, count = 6): string[] {
    const canvas = document.createElement('canvas')
    canvas.width = 48
    canvas.height = 48
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (ctx === null) return []
    ctx.drawImage(image, 0, 0, 48, 48)
    const { data } = ctx.getImageData(0, 0, 48, 48)
    const bins = new Map<number, { n: number; r: number; g: number; b: number }>()
    for (let index = 0; index < data.length; index += 4) {
        if (data[index + 3]! < 128) continue
        const [r, g, b] = [data[index]!, data[index + 1]!, data[index + 2]!]
        const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)
        const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 }
        bins.set(key, { n: bin.n + 1, r: bin.r + r, g: bin.g + g, b: bin.b + b })
    }
    const picked: { r: number; g: number; b: number }[] = []
    for (const bin of [...bins.values()].toSorted((a, b) => b.n - a.n)) {
        const mean = { r: bin.r / bin.n, g: bin.g / bin.n, b: bin.b / bin.n }
        const near = picked.some(
            other => Math.hypot(other.r - mean.r, other.g - mean.g, other.b - mean.b) < 48
        )
        if (!near) picked.push(mean)
        if (picked.length === count) break
    }
    return picked.map(({ r, g, b }) => `#${byte(r / 255)}${byte(g / 255)}${byte(b / 255)}`)
}
