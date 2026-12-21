export const MEME_DOCUMENT_VERSION = 1

export const MEME_MAX_EXPORT_DIMENSION = 4096
export const MEME_MAX_LAYERS = 64
export const MEME_EDITOR_STATE_MAX_LENGTH = 512_000
export const MEME_SNAP_THRESHOLD = 6

export type MemeTextAlign = 'left' | 'center' | 'right'
export type MemeTextStylePreset = 'meme' | 'plain'
export type MemeFontFamily = 'meme' | 'display' | 'body' | 'arabic' | 'persian'
export type MemeShapeKind = 'rect' | 'circle' | 'line'

export interface MemeTextLayer {
    id: string
    kind: 'text'
    x: number
    y: number
    width: number
    rotation: number
    text: string
    fontSize: number
    face: MemeFontFamily
    fontStyle: string
    align: MemeTextAlign
    fill: string
    stroke: string | null
    uppercase: boolean
    background: string | null
}

export interface MemeImageLayer {
    id: string
    kind: 'image'
    assetId: string
    x: number
    y: number
    width: number
    height: number
    rotation: number
}

export interface MemeShapeLayer {
    id: string
    kind: 'shape'
    shape: MemeShapeKind
    x: number
    y: number
    width: number
    height: number
    rotation: number
    fill: string | null
    stroke: string | null
    strokeWidth: number
}

export type MemeLayer = MemeTextLayer | MemeImageLayer | MemeShapeLayer

export type MemeCanvasPreset = 'source' | 'square' | 'portrait' | 'wide' | 'story'

export interface MemeDocument {
    version: typeof MEME_DOCUMENT_VERSION
    canvas: { width: number; height: number }
    background: { kind: 'color'; color: string } | { kind: 'asset'; assetId: string }
    layers: MemeLayer[]
}

export interface MemeBox {
    x: number
    y: number
    width: number
    height: number
}

export function createMemeShapeLayer(
    shape: MemeShapeKind,
    overrides: Partial<MemeShapeLayer> = {}
): MemeShapeLayer {
    return {
        id: overrides.id ?? crypto.randomUUID(),
        kind: 'shape',
        shape,
        x: overrides.x ?? 0,
        y: overrides.y ?? 0,
        width: overrides.width ?? (shape === 'line' ? 320 : 240),
        height: overrides.height ?? (shape === 'line' ? 12 : 180),
        rotation: overrides.rotation ?? 0,
        fill: overrides.fill !== undefined ? overrides.fill : shape === 'line' ? null : '#ef4444',
        stroke:
            overrides.stroke !== undefined
                ? overrides.stroke
                : shape === 'line'
                  ? '#ef4444'
                  : '#ffffff',
        strokeWidth: overrides.strokeWidth ?? (shape === 'line' ? 8 : 4),
    }
}

export function createMemeTextLayer(overrides: Partial<MemeTextLayer> = {}): MemeTextLayer {
    return {
        id: overrides.id ?? crypto.randomUUID(),
        kind: 'text',
        x: overrides.x ?? 0,
        y: overrides.y ?? 0,
        width: overrides.width ?? 600,
        rotation: overrides.rotation ?? 0,
        text: overrides.text ?? '',
        fontSize: overrides.fontSize ?? 72,
        face: overrides.face ?? 'display',
        fontStyle: overrides.fontStyle ?? '700',
        align: overrides.align ?? 'center',
        fill: overrides.fill ?? '#ffffff',
        stroke: overrides.stroke ?? null,
        uppercase: overrides.uppercase ?? false,
        background: overrides.background ?? null,
    }
}

export function memeTextPreset(layer: MemeTextLayer, preset: MemeTextStylePreset): MemeTextLayer {
    if (preset === 'meme') {
        return {
            ...layer,
            face: 'meme',
            fontStyle: '400',
            fill: '#ffffff',
            stroke: '#000000',
            align: 'center',
            uppercase: true,
            background: null,
        }
    }
    return {
        ...layer,
        face: 'body',
        fontStyle: '600',
        fill: '#ffffff',
        stroke: null,
        align: 'center',
        uppercase: false,
    }
}

export function memeLayerStrokeWidth(layer: MemeTextLayer): number {
    return layer.stroke ? Math.max(1, Math.round(layer.fontSize / 8)) : 0
}

const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/u

/**
 * The meme face is Anton, which has no Arabic glyphs: Arabic captions fall
 * through the stack to Noto Sans Arabic. Meme styling (the thick stroke)
 * always sets Arabic at the heavy weight, whichever face was picked, so the
 * caption stays as bold as its Latin counterpart. Latin glyphs in the same
 * string keep Anton at its only weight.
 */
export function memeFontStyleForText(layer: MemeTextLayer): string {
    const memeStyled = layer.face === 'meme' || layer.stroke !== null
    if (memeStyled && ARABIC_SCRIPT.test(layer.text)) {
        return layer.fontStyle.replace(/^\d{3}\b/u, '900')
    }
    return layer.fontStyle
}

export function memeDisplayText(layer: MemeTextLayer): string {
    return layer.uppercase ? layer.text.toLocaleUpperCase('en-US') : layer.text
}

export function coverRect(
    sourceWidth: number,
    sourceHeight: number,
    targetWidth: number,
    targetHeight: number
): MemeBox {
    const scale = Math.max(targetWidth / sourceWidth, targetHeight / sourceHeight)
    const width = sourceWidth * scale
    const height = sourceHeight * scale
    return {
        x: (targetWidth - width) / 2,
        y: (targetHeight - height) / 2,
        width,
        height,
    }
}

export function fitScale(
    containerWidth: number,
    containerHeight: number,
    documentWidth: number,
    documentHeight: number
): number {
    if (containerWidth <= 0 || containerHeight <= 0) return 1
    return Math.min(containerWidth / documentWidth, containerHeight / documentHeight, 1)
}

export function snapBox(
    dragged: MemeBox,
    others: MemeBox[],
    canvas: { width: number; height: number },
    threshold = MEME_SNAP_THRESHOLD
): { box: MemeBox; verticalGuides: number[]; horizontalGuides: number[] } {
    const boxes = [{ x: 0, y: 0, width: canvas.width, height: canvas.height }, ...others]
    const verticalTargets = boxes.flatMap(box => [box.x, box.x + box.width / 2, box.x + box.width])
    const horizontalTargets = boxes.flatMap(box => [
        box.y,
        box.y + box.height / 2,
        box.y + box.height,
    ])

    let { x, y } = dragged
    const verticalGuides: number[] = []
    const horizontalGuides: number[] = []

    for (const target of verticalTargets) {
        for (const point of [x, x + dragged.width / 2, x + dragged.width]) {
            const delta = target - point
            if (Math.abs(delta) <= threshold) {
                x += delta
                verticalGuides.push(target)
                break
            }
        }
        if (verticalGuides.length) break
    }
    for (const target of horizontalTargets) {
        for (const point of [y, y + dragged.height / 2, y + dragged.height]) {
            const delta = target - point
            if (Math.abs(delta) <= threshold) {
                y += delta
                horizontalGuides.push(target)
                break
            }
        }
        if (horizontalGuides.length) break
    }

    return { box: { ...dragged, x, y }, verticalGuides, horizontalGuides }
}

export function wrapTextLines(
    text: string,
    maxWidth: number,
    measure: (value: string) => number
): string[] {
    const lines: string[] = []
    for (const paragraph of text.split('\n')) {
        const words = paragraph.split(/\s+/u).filter(Boolean)
        if (!words.length) {
            lines.push('')
            continue
        }
        let current = ''
        for (const word of words) {
            const candidate = current ? `${current} ${word}` : word
            if (current && measure(candidate) > maxWidth) {
                lines.push(current)
                current = word
            } else {
                current = candidate
            }
        }
        lines.push(current)
    }
    return lines
}

export function memeExportSize(
    preset: MemeCanvasPreset,
    source: { width: number; height: number } | null
): { width: number; height: number } {
    const fixed: Partial<Record<MemeCanvasPreset, { width: number; height: number }>> = {
        square: { width: 1080, height: 1080 },
        portrait: { width: 1080, height: 1350 },
        wide: { width: 1920, height: 1080 },
        story: { width: 1080, height: 1920 },
    }
    const size = preset === 'source' && source ? source : fixed[preset]
    if (!size) return { width: 1080, height: 1080 }
    const longest = Math.max(size.width, size.height)
    if (longest <= MEME_MAX_EXPORT_DIMENSION) return { ...size }
    const scale = MEME_MAX_EXPORT_DIMENSION / longest
    return {
        width: Math.max(1, Math.round(size.width * scale)),
        height: Math.max(1, Math.round(size.height * scale)),
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function numberOr(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function stringOr(value: unknown, fallback: string): string {
    return typeof value === 'string' ? value : fallback
}

function parseTextLayer(value: Record<string, unknown>): MemeTextLayer | null {
    if (typeof value.id !== 'string' || !value.id) return null
    const faceCandidate = typeof value.face === 'string' ? value.face : value.fontFamily
    const face: MemeFontFamily = ['meme', 'display', 'body', 'arabic', 'persian'].includes(
        faceCandidate as string
    )
        ? (faceCandidate as MemeFontFamily)
        : 'display'
    const align: MemeTextAlign = ['left', 'center', 'right'].includes(value.align as string)
        ? (value.align as MemeTextAlign)
        : 'center'
    return {
        id: value.id,
        kind: 'text',
        x: numberOr(value.x, 0),
        y: numberOr(value.y, 0),
        width: Math.max(10, numberOr(value.width, 600)),
        rotation: numberOr(value.rotation, 0),
        text: stringOr(value.text, ''),
        fontSize: Math.round(Math.min(512, Math.max(6, numberOr(value.fontSize, 72)))),
        face,
        fontStyle: stringOr(value.fontStyle, '700'),
        align,
        fill: stringOr(value.fill, '#ffffff'),
        stroke: typeof value.stroke === 'string' ? value.stroke : null,
        uppercase: value.uppercase === true,
        background: typeof value.background === 'string' ? value.background : null,
    }
}

function parseImageLayer(value: Record<string, unknown>): MemeImageLayer | null {
    if (typeof value.id !== 'string' || !value.id) return null
    if (typeof value.assetId !== 'string' || !value.assetId) return null
    return {
        id: value.id,
        kind: 'image',
        assetId: value.assetId,
        x: numberOr(value.x, 0),
        y: numberOr(value.y, 0),
        width: Math.max(1, numberOr(value.width, 100)),
        height: Math.max(1, numberOr(value.height, 100)),
        rotation: numberOr(value.rotation, 0),
    }
}

function parseShapeLayer(value: Record<string, unknown>): MemeShapeLayer | null {
    if (typeof value.id !== 'string' || !value.id) return null
    const shape: MemeShapeKind = ['rect', 'circle', 'line'].includes(value.shape as string)
        ? (value.shape as MemeShapeKind)
        : 'rect'
    return {
        id: value.id,
        kind: 'shape',
        shape,
        x: numberOr(value.x, 0),
        y: numberOr(value.y, 0),
        width: Math.max(10, numberOr(value.width, 200)),
        height: Math.max(4, numberOr(value.height, shape === 'line' ? 12 : 160)),
        rotation: numberOr(value.rotation, 0),
        fill: typeof value.fill === 'string' ? value.fill : null,
        stroke: typeof value.stroke === 'string' ? value.stroke : null,
        strokeWidth: Math.min(48, Math.max(0, Math.round(numberOr(value.strokeWidth, 4)))),
    }
}

export function parseMemeDocument(value: unknown): MemeDocument | null {
    if (!isRecord(value) || value.version !== MEME_DOCUMENT_VERSION) return null
    if (!isRecord(value.canvas)) return null
    const width = numberOr(value.canvas.width, 0)
    const height = numberOr(value.canvas.height, 0)
    if (width <= 0 || height <= 0) return null

    let background: MemeDocument['background'] = { kind: 'color', color: '#111827' }
    if (isRecord(value.background)) {
        if (value.background.kind === 'asset' && typeof value.background.assetId === 'string') {
            background = { kind: 'asset', assetId: value.background.assetId }
        } else if (value.background.kind === 'color') {
            background = {
                kind: 'color',
                color: stringOr(value.background.color, '#111827'),
            }
        }
    }

    const layers: MemeLayer[] = []
    if (Array.isArray(value.layers)) {
        for (const entry of value.layers.slice(0, MEME_MAX_LAYERS)) {
            if (!isRecord(entry)) continue
            const layer =
                entry.kind === 'text'
                    ? parseTextLayer(entry)
                    : entry.kind === 'image'
                      ? parseImageLayer(entry)
                      : entry.kind === 'shape'
                        ? parseShapeLayer(entry)
                        : null
            if (layer) layers.push(layer)
        }
    }

    return {
        version: MEME_DOCUMENT_VERSION,
        canvas: { width, height },
        background,
        layers,
    }
}

export function serializeMemeDocument(document: MemeDocument): string {
    return JSON.stringify(document)
}
