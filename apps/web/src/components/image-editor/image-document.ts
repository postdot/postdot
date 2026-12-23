import { parse as parseCrop, type CropValue } from '@zriz/core'

/**
 * The editor document: one page and the objects on it, bottom to top.
 *
 * Everything visible is an object, the photo being edited included: it is the
 * locked image that covers the page. Coordinates are page pixels, `x`/`y` is the
 * top-left corner of the box before rotation, and rotation turns around it.
 */
export const DOCUMENT_VERSION = 2
export const MAX_PAGE_SIZE = 4096
export const MIN_PAGE_SIZE = 16
export const MAX_LAYERS = 64
export const MIN_FONT_SIZE = 6
export const MAX_FONT_SIZE = 1000

export type TextAlign = 'left' | 'center' | 'right'
export type FontId = 'grotesk' | 'poster' | 'system' | 'serif' | 'mono' | 'arabic' | 'persian'
export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'arrow'
export type PagePreset = 'original' | 'square' | 'portrait' | 'wide' | 'story'
export type TextStyle = 'plain' | 'title' | 'outline' | 'label'

export interface Size {
    width: number
    height: number
}

interface LayerBase {
    id: string
    x: number
    y: number
    width: number
    rotation: number
    opacity: number
    hidden: boolean
    locked: boolean
}

export interface TextLayer extends LayerBase {
    kind: 'text'
    text: string
    /** The box follows the text until someone gives it a width. */
    autoWidth: boolean
    fontSize: number
    typeface: FontId
    weight: number
    italic: boolean
    uppercase: boolean
    align: TextAlign
    lineHeight: number
    color: string
    outline: { color: string; width: number } | null
    background: string | null
}

export interface ImageLayer extends LayerBase {
    kind: 'image'
    assetId: string
    height: number
    /** Applied when drawing: the original image is never rewritten. */
    crop: CropValue | null
    radius: number
}

export interface ShapeLayer extends LayerBase {
    kind: 'shape'
    shape: ShapeKind
    height: number
    fill: string | null
    stroke: string | null
    strokeWidth: number
    radius: number
}

export type Layer = TextLayer | ImageLayer | ShapeLayer
export type LayerPatch = Partial<TextLayer> | Partial<ImageLayer> | Partial<ShapeLayer>

export interface ImageDocument {
    version: typeof DOCUMENT_VERSION
    /** A null color is a transparent page. */
    page: Size & { color: string | null }
    layers: Layer[]
}

export const PAGE_PRESETS: Record<Exclude<PagePreset, 'original'>, Size> = {
    square: { width: 1080, height: 1080 },
    portrait: { width: 1080, height: 1350 },
    wide: { width: 1920, height: 1080 },
    story: { width: 1080, height: 1920 },
}

const base = { x: 0, y: 0, rotation: 0, opacity: 1, hidden: false, locked: false }

export function createText(overrides: Partial<TextLayer> = {}): TextLayer {
    return {
        ...base,
        id: crypto.randomUUID(),
        kind: 'text',
        width: 0,
        text: '',
        autoWidth: true,
        fontSize: 72,
        typeface: 'grotesk',
        weight: 700,
        italic: false,
        uppercase: false,
        align: 'left',
        lineHeight: 1.15,
        color: '#ffffff',
        outline: null,
        background: null,
        ...overrides,
    }
}

export function createShape(
    shape: ShapeKind,
    color: string,
    overrides: Partial<ShapeLayer> = {}
): ShapeLayer {
    const open = isOpenShape(shape)
    return {
        ...base,
        id: crypto.randomUUID(),
        kind: 'shape',
        shape,
        width: 240,
        height: open ? 0 : 240,
        fill: open ? null : color,
        stroke: open ? color : null,
        strokeWidth: 8,
        radius: 0,
        ...overrides,
    }
}

export function createImage(
    assetId: string,
    size: Size,
    overrides: Partial<ImageLayer> = {}
): ImageLayer {
    return {
        ...base,
        id: crypto.randomUUID(),
        kind: 'image',
        assetId,
        ...size,
        crop: null,
        radius: 0,
        ...overrides,
    }
}

export function createBlankDocument(): ImageDocument {
    return {
        version: DOCUMENT_VERSION,
        page: { ...PAGE_PRESETS.square, color: '#ffffff' },
        layers: [],
    }
}

export function createPhotoDocument(assetId: string, natural: Size): ImageDocument {
    const page = clampPage(natural)
    return {
        version: DOCUMENT_VERSION,
        page: { ...page, color: null },
        layers: [createImage(assetId, page, { locked: true })],
    }
}

export function isOpenShape(shape: ShapeKind): boolean {
    return shape === 'line' || shape === 'arrow'
}

/** The photo being edited: the locked bottom image, as long as it covers the page. */
export function basePhoto(document: ImageDocument): ImageLayer | null {
    const layer = document.layers[0]
    if (layer?.kind !== 'image' || !layer.locked || layer.rotation !== 0) return null
    const { width, height } = document.page
    const covers =
        layer.x <= 1 &&
        layer.y <= 1 &&
        layer.x + layer.width >= width - 1 &&
        layer.y + layer.height >= height - 1
    return covers ? layer : null
}

export function clampPage(size: Size): Size {
    const scale = Math.min(1, MAX_PAGE_SIZE / Math.max(size.width, size.height))
    const side = (value: number) =>
        Math.min(MAX_PAGE_SIZE, Math.max(MIN_PAGE_SIZE, Math.round(value * scale)))
    return { width: side(size.width), height: side(size.height) }
}

export function coverRect(source: Size, target: Size) {
    const scale = Math.max(target.width / source.width, target.height / source.height)
    const width = source.width * scale
    const height = source.height * scale
    return { x: (target.width - width) / 2, y: (target.height - height) / 2, width, height }
}

export function matchPreset(page: Size, original: Size | null): PagePreset | null {
    if (original && page.width === original.width && page.height === original.height)
        return 'original'
    for (const [name, size] of Object.entries(PAGE_PRESETS)) {
        if (size.width === page.width && size.height === page.height) return name as PagePreset
    }
    return null
}

/** Scales one layer uniformly, keeping its center at `center`. */
function scaleLayer(layer: Layer, scale: number, height: number, center: Point): Layer {
    const angle = (layer.rotation * Math.PI) / 180
    const halfWidth = (layer.width * scale) / 2
    const halfHeight = (height * scale) / 2
    const placed = {
        x: center.x - (halfWidth * Math.cos(angle) - halfHeight * Math.sin(angle)),
        y: center.y - (halfWidth * Math.sin(angle) + halfHeight * Math.cos(angle)),
        width: layer.width * scale,
    }
    if (layer.kind === 'text') return { ...layer, ...placed, ...scaledType(layer, scale) }
    if (layer.kind === 'image')
        return { ...layer, ...placed, height: layer.height * scale, radius: layer.radius * scale }
    return {
        ...layer,
        ...placed,
        height: layer.height * scale,
        radius: layer.radius * scale,
        strokeWidth: layer.strokeWidth * scale,
    }
}

export function scaledType(layer: TextLayer, scale: number) {
    return {
        fontSize: Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, layer.fontSize * scale)),
        outline: layer.outline && { ...layer.outline, width: layer.outline.width * scale },
    }
}

interface Point {
    x: number
    y: number
}

/**
 * Gives the page another size. The photo covers it again; everything else keeps
 * its proportions and its place relative to the page, so nothing is stretched.
 */
export function resizePage(
    document: ImageDocument,
    next: Size,
    heightOf: (layer: Layer) => number
): ImageDocument {
    const { page } = document
    const photo = basePhoto(document)
    const scale = Math.min(next.width / page.width, next.height / page.height)
    return {
        ...document,
        page: { ...page, width: next.width, height: next.height },
        layers: document.layers.map(layer => {
            if (layer === photo) return { ...photo, ...coverRect(photo, next) }
            const height = heightOf(layer)
            const angle = (layer.rotation * Math.PI) / 180
            const cx =
                layer.x + (layer.width / 2) * Math.cos(angle) - (height / 2) * Math.sin(angle)
            const cy =
                layer.y + (layer.width / 2) * Math.sin(angle) + (height / 2) * Math.cos(angle)
            return scaleLayer(layer, scale, height, {
                x: (cx / page.width) * next.width,
                y: (cy / page.height) * next.height,
            })
        }),
    }
}

/** Replaces the crop of an image; the page follows when that image is the photo. */
export function cropImage(
    document: ImageDocument,
    layerId: string,
    crop: CropValue | null,
    size: Size
): ImageDocument {
    const layer = document.layers.find(item => item.id === layerId)
    if (layer?.kind !== 'image') return document
    if (layer === basePhoto(document)) {
        const page = clampPage(size)
        const offset = {
            x: (page.width - document.page.width) / 2,
            y: (page.height - document.page.height) / 2,
        }
        return {
            ...document,
            page: { ...document.page, ...page },
            layers: document.layers.map(item =>
                item === layer
                    ? { ...layer, crop, x: 0, y: 0, ...page }
                    : { ...item, x: item.x + offset.x, y: item.y + offset.y }
            ),
        }
    }
    const scale = Math.sqrt((layer.width * layer.height) / (size.width * size.height))
    const width = size.width * scale
    const height = size.height * scale
    return {
        ...document,
        layers: document.layers.map(item =>
            item === layer
                ? {
                      ...layer,
                      crop,
                      width,
                      height,
                      x: layer.x + (layer.width - width) / 2,
                      y: layer.y + (layer.height - height) / 2,
                  }
                : item
        ),
    }
}

/** `ink` is the color that reads on the page. */
export function textStyle(style: TextStyle, fontSize: number, ink: string): Partial<TextLayer> {
    const plain = { italic: false, uppercase: false, outline: null, background: null }
    switch (style) {
        case 'title':
            return { ...plain, typeface: 'grotesk', weight: 800, color: ink }
        case 'outline':
            return {
                ...plain,
                typeface: 'poster',
                weight: 400,
                uppercase: true,
                color: '#ffffff',
                outline: { color: '#000000', width: Math.max(1, Math.round(fontSize / 8)) },
            }
        case 'label':
            return {
                ...plain,
                typeface: 'grotesk',
                weight: 700,
                color: '#ffffff',
                background: '#111111',
            }
        case 'plain':
            return { ...plain, typeface: 'grotesk', weight: 400, color: ink }
    }
}

export type LayerMove = 'forward' | 'backward' | 'front' | 'back'

/** Moves the given layers in the stack. The photo always stays underneath. */
export function reorder(
    document: ImageDocument,
    ids: ReadonlySet<string>,
    move: LayerMove
): ImageDocument {
    const photo = basePhoto(document)
    const layers = document.layers.filter(layer => layer !== photo)
    const moving = layers.filter(layer => ids.has(layer.id))
    if (moving.length === 0) return document
    if (move === 'front' || move === 'back') {
        const rest = layers.filter(layer => !ids.has(layer.id))
        layers.splice(
            0,
            layers.length,
            ...(move === 'front' ? [...rest, ...moving] : [...moving, ...rest])
        )
    } else {
        const step = move === 'forward' ? 1 : -1
        for (const layer of step === 1 ? moving.toReversed() : moving) {
            const index = layers.indexOf(layer)
            const other = layers[index + step]
            if (other === undefined || ids.has(other.id)) continue
            layers[index] = other
            layers[index + step] = layer
        }
    }
    return { ...document, layers: photo ? [photo, ...layers] : layers }
}

/** Puts one layer at a position of the stack, 0 being the bottom. */
export function moveToIndex(document: ImageDocument, id: string, index: number): ImageDocument {
    const layer = document.layers.find(item => item.id === id)
    if (!layer || layer === basePhoto(document)) return document
    const layers = document.layers.filter(item => item !== layer)
    layers.splice(Math.max(basePhoto(document) ? 1 : 0, index), 0, layer)
    return { ...document, layers }
}

/** Colors the document already uses, most recent object first. */
export function documentColors(document: ImageDocument): string[] {
    const colors = document.layers.toReversed().flatMap(layer => {
        if (layer.kind === 'text') return [layer.color, layer.outline?.color, layer.background]
        if (layer.kind === 'shape') return [layer.fill, layer.stroke]
        return []
    })
    return [
        ...new Set(
            [...colors, document.page.color]
                .filter((color): color is string => Boolean(color))
                .map(color => color.toLowerCase())
        ),
    ]
}

// ---------------------------------------------------------------------------
// Reading stored documents

type Fields = Record<string, unknown>

function isRecord(value: unknown): value is Fields {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function number(value: unknown, fallback: number, min = -Infinity, max = Infinity): number {
    const read = typeof value === 'number' && Number.isFinite(value) ? value : fallback
    return Math.min(max, Math.max(min, read))
}

function color(value: unknown): string | null {
    return typeof value === 'string' && /^#(?:[\da-f]{6}|[\da-f]{8})$/iu.test(value)
        ? value.toLowerCase()
        : null
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
    return options.includes(value as T) ? (value as T) : fallback
}

const FONT_IDS = ['grotesk', 'poster', 'system', 'serif', 'mono', 'arabic', 'persian'] as const
const ALIGNS = ['left', 'center', 'right'] as const
const SHAPES = ['rect', 'ellipse', 'line', 'arrow'] as const

function readBase(value: Fields) {
    if (typeof value.id !== 'string' || value.id === '') return null
    return {
        id: value.id,
        x: number(value.x, 0),
        y: number(value.y, 0),
        width: number(value.width, 100, 0),
        rotation: number(value.rotation, 0),
        opacity: number(value.opacity, 1, 0, 1),
        hidden: value.hidden === true,
        locked: value.locked === true,
    }
}

function readLayer(value: unknown): Layer | null {
    if (!isRecord(value)) return null
    const shared = readBase(value)
    if (shared === null) return null
    if (value.kind === 'text') {
        const outline = isRecord(value.outline) ? color(value.outline.color) : null
        return {
            ...shared,
            kind: 'text',
            text: typeof value.text === 'string' ? value.text : '',
            autoWidth: value.autoWidth === true,
            fontSize: number(value.fontSize, 72, MIN_FONT_SIZE, MAX_FONT_SIZE),
            typeface: oneOf(value.typeface, FONT_IDS, 'grotesk'),
            weight: number(value.weight, 700, 100, 900),
            italic: value.italic === true,
            uppercase: value.uppercase === true,
            align: oneOf(value.align, ALIGNS, 'center'),
            lineHeight: number(value.lineHeight, 1.15, 0.5, 4),
            color: color(value.color) ?? '#ffffff',
            outline:
                outline === null
                    ? null
                    : {
                          color: outline,
                          width: number((value.outline as Fields).width, 4, 0, 400),
                      },
            background: color(value.background),
        }
    }
    const height = number(value.height, 100, 0)
    const radius = number(value.radius, 0, 0)
    if (value.kind === 'image') {
        if (typeof value.assetId !== 'string' || value.assetId === '') return null
        const crop = value.crop == null ? null : parseCrop(value.crop)
        return { ...shared, kind: 'image', assetId: value.assetId, height, radius, crop }
    }
    if (value.kind !== 'shape') return null
    return {
        ...shared,
        kind: 'shape',
        shape: oneOf(value.shape, SHAPES, 'rect'),
        height,
        radius,
        fill: color(value.fill),
        stroke: color(value.stroke),
        strokeWidth: number(value.strokeWidth, 4, 0, 400),
    }
}

/** Version 1 (0.10 and 0.11) kept the photo apart and styled every text as a caption. */
function upgrade(value: Fields): Fields {
    const page = isRecord(value.canvas) ? value.canvas : {}
    const background = isRecord(value.background) ? value.background : {}
    const fonts: Record<string, FontId> = {
        meme: 'poster',
        display: 'grotesk',
        body: 'system',
        arabic: 'arabic',
        persian: 'persian',
    }
    const layers = (Array.isArray(value.layers) ? value.layers : []).filter(isRecord).map(layer => {
        if (layer.kind === 'text') {
            const fontSize = number(layer.fontSize, 72)
            const style = typeof layer.fontStyle === 'string' ? layer.fontStyle : ''
            return {
                ...layer,
                autoWidth: false,
                typeface: fonts[String(layer.face ?? layer.fontFamily)] ?? 'grotesk',
                weight: Number(/\d{3}/u.exec(style)?.[0] ?? 700),
                italic: style.includes('italic'),
                lineHeight: 1.12,
                color: layer.fill,
                outline: color(layer.stroke) && {
                    color: layer.stroke,
                    width: Math.max(1, Math.round(fontSize / 8)),
                },
            }
        }
        if (layer.kind !== 'shape') return layer
        const shape = layer.shape === 'circle' ? 'ellipse' : layer.shape
        return {
            ...layer,
            shape,
            fill: shape === 'line' ? null : layer.fill,
            stroke: shape === 'line' ? (layer.stroke ?? layer.fill) : layer.stroke,
            radius: shape === 'rect' ? 8 : 0,
        }
    })
    const photo = background.kind === 'asset' && {
        id: 'photo',
        kind: 'image',
        assetId: background.assetId,
        locked: true,
        x: 0,
        y: 0,
        width: page.width,
        height: page.height,
    }
    return {
        version: DOCUMENT_VERSION,
        page: { ...page, color: photo ? null : (background.color ?? '#ffffff') },
        layers: photo ? [photo, ...layers] : layers,
    }
}

export function parseDocument(input: unknown): ImageDocument | null {
    if (!isRecord(input)) return null
    const value = input.version === 1 ? upgrade(input) : input
    if (value.version !== DOCUMENT_VERSION || !isRecord(value.page)) return null
    const width = number(value.page.width, 0)
    const height = number(value.page.height, 0)
    if (width <= 0 || height <= 0) return null
    return {
        version: DOCUMENT_VERSION,
        page: { ...clampPage({ width, height }), color: color(value.page.color) },
        layers: (Array.isArray(value.layers) ? value.layers : [])
            .slice(0, MAX_LAYERS)
            .map(readLayer)
            .filter(layer => layer !== null),
    }
}

/** Covers the page with the photo at its real proportions (upgraded documents). */
export function refitPhoto(document: ImageDocument, natural: Size): ImageDocument {
    const photo = basePhoto(document)
    if (photo === null) return document
    const ratio = natural.width / natural.height
    if (Math.abs(photo.width / photo.height - ratio) < 0.005) return document
    const placed = { ...photo, ...coverRect(natural, document.page) }
    return { ...document, layers: document.layers.map(item => (item === photo ? placed : item)) }
}
