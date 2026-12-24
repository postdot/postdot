import { ADJUSTMENTS, NO_ADJUSTMENTS, type Adjustments } from './adjustments'

/** Settings that go well together. Choosing one sets the sliders, which stay free to move. */
export const FILTERS = {
    none: NO_ADJUSTMENTS,
    vivid: { ...NO_ADJUSTMENTS, contrast: 16, saturation: 32, brightness: 4 },
    golden: { ...NO_ADJUSTMENTS, warmth: 46, brightness: 6, contrast: 6, saturation: 10, fade: 12 },
    cool: { ...NO_ADJUSTMENTS, warmth: -38, contrast: 8, saturation: -8, tint: -6 },
    soft: { ...NO_ADJUSTMENTS, contrast: -18, brightness: 10, saturation: -14, fade: 18 },
    faded: { ...NO_ADJUSTMENTS, fade: 62, saturation: -26, warmth: 14, tint: 8 },
    dramatic: { ...NO_ADJUSTMENTS, contrast: 42, saturation: -22, brightness: -8 },
    mono: { ...NO_ADJUSTMENTS, saturation: -100, contrast: 8 },
    noir: { ...NO_ADJUSTMENTS, saturation: -100, contrast: 48, brightness: -12 },
} as const satisfies Record<string, Adjustments>

export type Filter = keyof typeof FILTERS
export const FILTER_NAMES = Object.keys(FILTERS) as Filter[]

/** The filter these settings are, if nobody moved a slider since. */
export function filterOf(values: Adjustments): Filter | null {
    return (
        FILTER_NAMES.find(name =>
            ADJUSTMENTS.every(setting => FILTERS[name][setting] === values[setting])
        ) ?? null
    )
}
