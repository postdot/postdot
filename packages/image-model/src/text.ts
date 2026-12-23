import type { TextLayer } from './image-document'

const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/u

/** Anton has one heavy weight and no Arabic: Arabic text beside it needs its Black. */
export function fontWeight(layer: Pick<TextLayer, 'typeface' | 'weight' | 'text'>): number {
    return layer.typeface === 'poster' && ARABIC_SCRIPT.test(layer.text) ? 900 : layer.weight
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

/** What a face says of itself at the size of the layer. */
export interface FaceMetrics {
    readonly measure: Measure
    readonly ascent: number
    readonly descent: number
}

/** The lines of a text, measured by whoever draws it. */
export function layoutLines(
    layer: TextLayer,
    { measure, ascent, descent }: FaceMetrics
): TextLayout {
    const text = displayText(layer)
    const lines = (
        layer.autoWidth ? text.split('\n') : wrapText(text, layer.width + 0.5, measure)
    ).map(line => ({ text: line, width: measure(line) }))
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

/** How much of the free width stands before a line. */
export const alignShare = ({ align }: Pick<TextLayer, 'align'>) =>
    align === 'left' ? 0 : align === 'center' ? 0.5 : 1

/** An automatic box takes this width and grows from its aligned side. */
export function growText(layer: TextLayer, width: number): TextLayer {
    const shift = (layer.width - width) * alignShare(layer)
    const angle = (layer.rotation * Math.PI) / 180
    return {
        ...layer,
        width,
        x: layer.x + shift * Math.cos(angle),
        y: layer.y + shift * Math.sin(angle),
    }
}
