export type FontGroup = 'sans' | 'serif' | 'display' | 'hand' | 'mono' | 'arabic'

export interface Font {
    /** Stored in documents, and the name of its `--font-canvas-*` stack: never rename one. */
    id: string
    name: string
    group: FontGroup
    weights: readonly number[]
}

const range = (from: number, to: number) =>
    Array.from({ length: (to - from) / 100 + 1 }, (_, index) => from + index * 100)

const font = (group: FontGroup, id: string, name: string, weights: readonly number[]): Font => ({
    id,
    name,
    group,
    weights,
})

/**
 * Every face is served by Postdot and downloaded when a text or a menu row first shows it.
 * The stacks and their files are in `fonts.css`.
 */
export const FONTS: readonly Font[] = [
    font('sans', 'grotesk', 'Host Grotesk', range(300, 800)),
    font('sans', 'inter', 'Inter', range(100, 900)),
    font('sans', 'poppins', 'Poppins', [400, 600, 700, 800]),
    font('sans', 'montserrat', 'Montserrat', range(100, 900)),
    font('sans', 'dm-sans', 'DM Sans', range(100, 900)),
    font('sans', 'manrope', 'Manrope', range(200, 800)),
    font('sans', 'outfit', 'Outfit', range(100, 900)),
    font('sans', 'space-grotesk', 'Space Grotesk', range(300, 700)),
    font('sans', 'nunito', 'Nunito', range(200, 900)),
    font('sans', 'bricolage', 'Bricolage Grotesque', range(200, 800)),
    font('sans', 'archivo', 'Archivo', range(100, 900)),
    font('sans', 'system', 'System', [400, 700]),
    font('serif', 'playfair', 'Playfair Display', range(400, 900)),
    font('serif', 'lora', 'Lora', range(400, 700)),
    font('serif', 'fraunces', 'Fraunces', range(100, 900)),
    font('serif', 'dm-serif', 'DM Serif Display', [400]),
    font('serif', 'abril', 'Abril Fatface', [400]),
    font('serif', 'serif', 'Georgia', [400, 700]),
    font('display', 'poster', 'Anton', [400]),
    font('display', 'bebas', 'Bebas Neue', [400]),
    font('display', 'oswald', 'Oswald', range(200, 700)),
    font('display', 'archivo-black', 'Archivo Black', [400]),
    font('display', 'bangers', 'Bangers', [400]),
    font('hand', 'caveat', 'Caveat', range(400, 700)),
    font('hand', 'dancing', 'Dancing Script', range(400, 700)),
    font('hand', 'pacifico', 'Pacifico', [400]),
    font('hand', 'marker', 'Permanent Marker', [400]),
    font('mono', 'jetbrains', 'JetBrains Mono', range(100, 800)),
    font('mono', 'mono', 'Monospace', [400, 700]),
    font('arabic', 'arabic', 'Noto Sans Arabic', [400, 700, 900]),
    font('arabic', 'persian', 'Vazirmatn', range(100, 900)),
    font('arabic', 'cairo', 'Cairo', range(200, 1000)),
    font('arabic', 'reem', 'Reem Kufi', range(400, 700)),
    font('arabic', 'amiri', 'Amiri', [400, 700]),
    font('arabic', 'lalezar', 'Lalezar', [400]),
]

const BY_ID = new Map(FONTS.map(item => [item.id, item]))

export const DEFAULT_FONT = FONTS[0]!

export const fontOf = (id: string): Font => BY_ID.get(id) ?? DEFAULT_FONT

export const isFont = (id: unknown): id is string => typeof id === 'string' && BY_ID.has(id)

/** The weight a face really has nearest to the one asked for. */
export function nearestWeight(id: string, weight: number): number {
    return fontOf(id).weights.reduce((best, item) =>
        Math.abs(item - weight) < Math.abs(best - weight) ? item : best
    )
}

/** Regular and bold, or the nearest the face has. */
export function toggleBold({ typeface, weight }: { typeface: string; weight: number }): number {
    return nearestWeight(typeface, weight >= 600 ? 400 : 700)
}
