import type { Layer, TextLayer } from './image-document'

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

const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/u

/** Anton has one heavy weight and no Arabic: Arabic text beside it needs its Black. */
export function fontWeight(layer: Pick<TextLayer, 'typeface' | 'weight' | 'text'>): number {
    return layer.typeface === 'poster' && ARABIC_SCRIPT.test(layer.text) ? 900 : layer.weight
}

export function fontCss(layer: TextLayer): string {
    return `${layer.italic ? 'italic ' : ''}${fontWeight(layer)} ${layer.fontSize}px ${fontStack(layer.typeface)}`
}

export function displayText(layer: Pick<TextLayer, 'text' | 'uppercase'>): string {
    return layer.uppercase ? layer.text.toLocaleUpperCase() : layer.text
}

export type Measure = (text: string) => number

/** Wraps like a `pre-wrap` text box does: at spaces, then inside a word too long to fit. */
export function wrapText(text: string, maxWidth: number, measure: Measure): string[] {
    const lines: string[] = []
    for (const paragraph of text.split('\n')) {
        let line = ''
        for (const word of paragraph.match(/\s+|\S+/gu) ?? []) {
            // A space never wraps by itself: it hangs at the end of the line.
            if (/^\s/u.test(word) || measure(line + word) <= maxWidth) {
                line += word
                continue
            }
            if (line.trim() !== '') {
                lines.push(line.trimEnd())
                line = ''
            }
            for (const character of word) {
                if (line !== '' && measure(line + character) > maxWidth) {
                    lines.push(line)
                    line = ''
                }
                line += character
            }
        }
        lines.push(line.trimEnd())
    }
    return lines
}

export interface TextLayout {
    lines: { text: string; width: number }[]
    width: number
    height: number
    lineHeight: number
    /** From the top of a line to its baseline, placed as CSS places it. */
    baseline: number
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
    const text = displayText(layer)
    const lines = (
        layer.autoWidth ? text.split('\n') : wrapText(text, layer.width + 0.5, measure)
    ).map(line => ({ text: line, width: measure(line) }))
    const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = ctx.measureText('x')
    const lineHeight = layer.fontSize * layer.lineHeight
    return {
        lines,
        width: layer.autoWidth
            ? Math.max(layer.fontSize * 0.25, ...lines.map(line => line.width))
            : layer.width,
        height: lines.length * lineHeight,
        lineHeight,
        baseline: (lineHeight - (ascent + descent)) / 2 + ascent,
    }
}

export function layerHeight(layer: Layer): number {
    return layer.kind === 'text' ? layoutText(layer).height : layer.height
}

/** After its text or type changed, an automatic box grows from its aligned side. */
export function fitText(layer: TextLayer): TextLayer {
    if (!layer.autoWidth) return layer
    const { width } = layoutText(layer)
    const share = layer.align === 'left' ? 0 : layer.align === 'center' ? 0.5 : 1
    const shift = (layer.width - width) * share
    const angle = (layer.rotation * Math.PI) / 180
    return {
        ...layer,
        width,
        x: layer.x + shift * Math.cos(angle),
        y: layer.y + shift * Math.sin(angle),
    }
}

/** Resolves once the face can draw this text, so it is never measured in a fallback. */
export async function loadFont(layer: TextLayer): Promise<void> {
    await document.fonts.load(fontCss(layer), layer.text || 'a').catch(() => [])
}
