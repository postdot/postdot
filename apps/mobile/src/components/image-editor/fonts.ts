import {
    fontOf,
    fontWeight,
    layoutLines,
    type TextLayer,
    type TextLayout,
} from '@postdot/image-model'
import {
    FontSlant,
    loadData,
    Skia,
    TextAlign,
    TextDirection,
    type SkCanvas,
    type SkPaint,
    type SkParagraph,
    type SkTypefaceFontProvider,
} from '@shopify/react-native-skia'
import { Platform } from 'react-native'

import { contentDirection } from '../../lib/text-direction'
import { fontFiles } from './font-files'

/** The phone's own faces, for the three ids that name no file. */
const PHONE_FACES: Readonly<Record<string, string>> =
    Platform.OS === 'ios'
        ? { system: '.AppleSystemUIFont', serif: 'Georgia', mono: 'Menlo' }
        : { system: 'sans-serif', serif: 'serif', mono: 'monospace' }

const SUBSETS = ['', '-more', '-arabic']
const EVERY_SCRIPT = 'arabic'

let provider: SkTypefaceFontProvider | null = null
const loading = new Map<string, Promise<void>>()
const listeners = new Set<() => void>()
let layouts = new WeakMap<TextLayer, TextLayout>()

function faces(): SkTypefaceFontProvider {
    return (provider ??= Skia.TypefaceFontProvider.Make())
}

/** Reads the files of a face the first time a text or a menu shows it. */
export function loadFace(id: string): Promise<void> {
    const known = loading.get(id)
    if (known !== undefined) return known
    const reading = Promise.all(
        (fontFiles[id] ?? []).flatMap((files, subset) =>
            files.map(async file => {
                const face = await loadData(file, data =>
                    Skia.Typeface.MakeFreeTypeFaceFromData(data)
                )
                if (face !== null) faces().registerFont(face, `${id}${SUBSETS[subset]}`)
            })
        )
    ).then(() => {
        // Widths measured before came from another face.
        layouts = new WeakMap()
        for (const listener of listeners) listener()
    })
    loading.set(id, reading)
    return reading
}

export function onFaces(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/** Every face a document writes with, and the one that writes Arabic beside any of them. */
export function loadFacesOf(layers: readonly { readonly kind: string }[]): Promise<unknown> {
    const ids = layers.flatMap(layer =>
        layer.kind === 'text' ? [(layer as TextLayer).typeface] : []
    )
    return Promise.all([...new Set([...ids, 'grotesk', EVERY_SCRIPT])].map(loadFace))
}

function familiesOf(id: string): string[] {
    const own = PHONE_FACES[id]
    return [
        ...(own === undefined ? SUBSETS.map(subset => `${id}${subset}`) : [own]),
        'grotesk',
        EVERY_SCRIPT,
    ]
}

/** One line of a text, shaped by Skia, so that Arabic joins and emoji show. */
function shape(layer: TextLayer, text: string, ink?: SkPaint): SkParagraph {
    const weight = fontWeight(layer)
    const builder = Skia.ParagraphBuilder.Make(
        {
            textAlign: TextAlign.Left,
            textDirection: contentDirection(text) === 'rtl' ? TextDirection.RTL : TextDirection.LTR,
            maxLines: 1,
        },
        faces()
    )
    builder.pushStyle(
        {
            color: Skia.Color(layer.color),
            fontFamilies: familiesOf(layer.typeface),
            fontSize: layer.fontSize,
            fontStyle: { weight, slant: layer.italic ? FontSlant.Italic : FontSlant.Upright },
        },
        ink
    )
    builder.addText(text)
    const paragraph = builder.pop().build()
    paragraph.layout(1_000_000)
    return paragraph
}

/** Layers never change in place, so each one is measured once. */
export function layoutText(layer: TextLayer): TextLayout {
    const known = layouts.get(layer)
    if (known !== undefined) return known
    const line = shape(layer, 'x').getLineMetrics()[0]
    const layout = layoutLines(layer, {
        measure: text => (text === '' ? 0 : shape(layer, text).getMaxIntrinsicWidth()),
        // Skia gives the ascent upwards on some platforms.
        ascent: Math.abs(line?.ascent ?? layer.fontSize * 0.95),
        descent: Math.abs(line?.descent ?? layer.fontSize * 0.25),
    })
    layouts.set(layer, layout)
    return layout
}

/** Draws a line with its left edge and its baseline at a point. */
export function drawLine(
    canvas: SkCanvas,
    layer: TextLayer,
    text: string,
    x: number,
    baseline: number,
    ink?: SkPaint
): void {
    if (text === '') return
    const paragraph = shape(layer, text, ink)
    paragraph.paint(canvas, x, baseline - (paragraph.getLineMetrics()[0]?.baseline ?? 0))
}

export const faceName = (id: string) => fontOf(id).name
