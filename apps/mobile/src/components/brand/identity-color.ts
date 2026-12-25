/** The two ends of the colour an identity takes from its seed: the same as in Studio. */
export function identityColors(seed: string): readonly [string, string] {
    let hash = 2166136261
    for (const character of seed) {
        hash ^= character.codePointAt(0) ?? 0
        hash = Math.imul(hash, 16777619)
    }
    return hueColors((hash >>> 0) % 360)
}

/** The two ends of the colour somebody chose for it. */
export function hueColors(hue: number): readonly [string, string] {
    return [oklch(0.64, 0.13, hue), oklch(0.5, 0.14, (hue + 35) % 360)]
}

/** Android draws no `oklch()`: the same colour, in sRGB. */
function oklch(lightness: number, chroma: number, hue: number): string {
    const angle = (hue * Math.PI) / 180
    const [a, b] = [chroma * Math.cos(angle), chroma * Math.sin(angle)]
    const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
    const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
    const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
    const channels = [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ]
    return `#${channels
        .map(linear => {
            const value = Math.min(1, Math.max(0, linear))
            const encoded = value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055
            return Math.round(encoded * 255)
                .toString(16)
                .padStart(2, '0')
        })
        .join('')}`
}
