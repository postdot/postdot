import {
    fontWeight,
    growText,
    layoutLines,
    type Layer,
    type Measure,
    type TextLayer,
    type TextLayout,
} from '@postdot/image-model'

const stacks = new Map<string, string>()

/** The stacks live in `fonts.css`; canvas 2d cannot read var() itself. */
function fontStack(typeface: string): string {
    // Persian swaps the script face, and people can change language with the editor open.
    const key = `${document.documentElement.lang} ${typeface}`
    const known = stacks.get(key)
    if (known !== undefined) return known
    const styles = getComputedStyle(document.documentElement)
    let value = styles.getPropertyValue(`--font-canvas-${typeface}`).trim()
    for (let depth = 0; depth < 3 && value.includes('var('); depth += 1) {
        value = value.replace(/var\((--[a-z\d-]+)\)/gu, (_match, name: string) =>
            styles.getPropertyValue(name).trim()
        )
    }
    if (value === '') return 'sans-serif'
    stacks.set(key, value)
    return value
}

export function fontCss(layer: TextLayer): string {
    return `${layer.italic ? 'italic ' : ''}${fontWeight(layer)} ${layer.fontSize}px ${fontStack(layer.typeface)}`
}

let context: CanvasRenderingContext2D | null = null
let layouts = new WeakMap<TextLayer, TextLayout>()

/** Measures again after a face arrived: until then widths came from a fallback. */
export function forgetLayouts() {
    layouts = new WeakMap()
}

/** Layers never change in place, so each one is measured once. */
export function layoutText(layer: TextLayer): TextLayout {
    const known = layouts.get(layer)
    if (known) return known
    const layout = measureText(layer)
    layouts.set(layer, layout)
    return layout
}

function measureText(layer: TextLayer): TextLayout {
    context ??= document.createElement('canvas').getContext('2d')
    const ctx = context!
    ctx.font = fontCss(layer)
    const measure: Measure = text => ctx.measureText(text).width
    const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = ctx.measureText('x')
    return layoutLines(layer, { measure, ascent, descent })
}

export function layerHeight(layer: Layer): number {
    return layer.kind === 'text' ? layoutText(layer).height : layer.height
}

/** After its text or type changed, an automatic box grows from its aligned side. */
export function fitText(layer: TextLayer): TextLayer {
    if (!layer.autoWidth) return layer
    return growText(layer, layoutText(layer).width)
}

/** Resolves once the face can draw this text, so it is never measured in a fallback. */
export async function loadFont(layer: TextLayer): Promise<void> {
    await document.fonts.load(fontCss(layer), layer.text || 'a').catch(() => [])
}
