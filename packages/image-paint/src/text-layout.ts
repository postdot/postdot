import {
    fontWeight,
    growText,
    layoutLines,
    type Layer,
    type Measure,
    type TextLayer,
    type TextLayout,
} from '@postdot/image-model'

import { newCanvas, paintPlatform } from './platform'

export function fontCss(layer: TextLayer): string {
    return `${layer.italic ? 'italic ' : ''}${fontWeight(layer)} ${layer.fontSize}px ${paintPlatform().fontStack(layer.typeface)}`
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
    context ??= newCanvas(1, 1).getContext('2d')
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
