import { adjustmentMin, ADJUSTMENTS, NO_ADJUSTMENTS, type Adjustments } from './adjustments'
import { toCrop, toFrame, type Crop, type CropState } from './crop'
import {
    MAX_SHADOW,
    MAX_SOFTEN,
    NO_EFFECTS,
    scaleEffects,
    type Effects,
    type Shadow,
} from './effects'
import { DEFAULT_FONT, isFont } from './fonts'
import { type Bounds, boxCenter, type Point } from './geometry'
import { cleanSvg } from './svg'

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
export const MAX_NAME = 80
export const MAX_GROUP_DEPTH = 8
export const MIN_FONT_SIZE = 6
export const MAX_FONT_SIZE = 1000
export const MAX_STROKES = 400
export const MAX_STROKE_POINTS = 1200
export const MAX_STROKE_SIZE = 400
export const MAX_PATH_POINTS = 1000
/** How far from the page a point of a path may stand: past this, no renderer is exact. */
export const MAX_PATH_REACH = 100_000

export type TextAlign = 'left' | 'center' | 'right'
export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'arrow'
export type PagePreset = 'original' | 'square' | 'portrait' | 'wide' | 'story'
export type TextStyle = 'plain' | 'title' | 'outline' | 'label'

export interface Size {
    width: number
    height: number
}

export interface LayerGroup {
    id: string
    /** Null until someone names it. */
    name: string | null
}

interface LayerBase extends Effects {
    id: string
    /** Null until someone names it: it is then called after what it shows. */
    name: string | null
    x: number
    y: number
    width: number
    rotation: number
    opacity: number
    hidden: boolean
    locked: boolean
    /**
     * The groups it is in, the widest first. Layers sharing one are neighbors in the stack, and
     * are picked and moved as one.
     */
    groups: readonly LayerGroup[]
}

export interface TextLayer extends LayerBase {
    kind: 'text'
    text: string
    /** The box follows the text until someone gives it a width. */
    autoWidth: boolean
    fontSize: number
    typeface: string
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
    /** Applied when drawing, as the adjustments are: the original is never rewritten. */
    crop: Crop | null
    adjustments: Adjustments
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

/** A drawing, such as a logo: sharp at any size. */
export interface VectorLayer extends LayerBase {
    kind: 'vector'
    height: number
    /** Always as `cleanSvg` wrote it. */
    svg: string
}

/** Hides what is under it, such as a name in a screenshot. */
export interface BlurLayer extends LayerBase {
    kind: 'blur'
    height: number
    effect: 'blur' | 'pixels'
    /** Size of the cells, in page pixels. */
    amount: number
    radius: number
}

export type StrokeTool = 'pencil' | 'brush' | 'eraser'

export interface Stroke {
    tool: StrokeTool
    color: string
    /** Its width, in the units of the drawing. */
    size: number
    /** One after the other: x, y, and the share of the width there, from 0 to 1. */
    points: number[]
}

/** Drawn by hand. */
export interface DrawingLayer extends LayerBase {
    kind: 'drawing'
    height: number
    /** The part of the drawing its box shows, in the units its strokes are written in. */
    view: Bounds
    strokes: Stroke[]
}

export type PathCap = 'round' | 'butt' | 'square'
export type PathJoin = 'round' | 'miter'

/** A point a path passes by, and its handles, given from the point itself. */
export interface PathPoint extends Point {
    /** Pulls the line that arrives. Null when it arrives straight. */
    in: Point | null
    /** Pulls the line that leaves. */
    out: Point | null
}

/** Drawn with the pen: lines and curves from point to point. */
export interface PathLayer extends LayerBase {
    kind: 'path'
    height: number
    /** What its box shows, in the units its points are written in. */
    view: Bounds
    points: readonly PathPoint[]
    /** The last point is joined to the first. */
    closed: boolean
    fill: string | null
    stroke: string | null
    /** In page pixels: a path that is stretched keeps the width of its line. */
    strokeWidth: number
    cap: PathCap
    join: PathJoin
}

export type Layer =
    | TextLayer
    | ImageLayer
    | VectorLayer
    | ShapeLayer
    | BlurLayer
    | DrawingLayer
    | PathLayer
export type LayerPatch =
    | Partial<TextLayer>
    | Partial<ImageLayer>
    | Partial<VectorLayer>
    | Partial<ShapeLayer>
    | Partial<BlurLayer>
    | Partial<DrawingLayer>
    | Partial<PathLayer>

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

let made = 0

/** Unique in a document is enough, and works where a page or a phone has no `crypto`. */
export function layerId(): string {
    made += 1
    return `${Date.now().toString(36)}-${made.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

const base = {
    x: 0,
    y: 0,
    rotation: 0,
    opacity: 1,
    hidden: false,
    locked: false,
    name: null,
    groups: [],
    ...NO_EFFECTS,
}

export function createText(overrides: Partial<TextLayer> = {}): TextLayer {
    return {
        ...base,
        id: layerId(),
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
        id: layerId(),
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

export function createBlur(page: Size): BlurLayer {
    return {
        ...base,
        id: layerId(),
        kind: 'blur',
        width: 240,
        height: 120,
        effect: 'blur',
        // Strong enough from the start that no word can be read through it.
        amount: Math.max(8, Math.round(Math.max(page.width, page.height) / 36)),
        radius: 0,
    }
}

export function createImage(
    assetId: string,
    size: Size,
    overrides: Partial<ImageLayer> = {}
): ImageLayer {
    return {
        ...base,
        id: layerId(),
        kind: 'image',
        assetId,
        ...size,
        crop: null,
        adjustments: NO_ADJUSTMENTS,
        radius: 0,
        ...overrides,
    }
}

export function createVector(
    svg: string,
    size: Size,
    overrides: Partial<VectorLayer> = {}
): VectorLayer {
    return { ...base, id: layerId(), kind: 'vector', svg, ...size, ...overrides }
}

/** A drawing whose units are page pixels, where it was drawn. */
export function createDrawing(
    strokes: Stroke[],
    view: Bounds,
    overrides: Partial<DrawingLayer> = {}
): DrawingLayer {
    return { ...base, id: layerId(), kind: 'drawing', ...view, view, strokes, ...overrides }
}

/** A path whose units are page pixels, where it was drawn. */
export function createPath(
    points: readonly PathPoint[],
    view: Bounds,
    overrides: Partial<PathLayer> = {}
): PathLayer {
    return {
        ...base,
        id: layerId(),
        kind: 'path',
        ...view,
        view,
        points,
        closed: false,
        fill: null,
        stroke: '#111111',
        strokeWidth: 4,
        cap: 'round',
        join: 'round',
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

export function patchLayers(
    document: ImageDocument,
    ids: ReadonlySet<string> | readonly string[],
    patch: (layer: Layer) => LayerPatch
): ImageDocument {
    const set = new Set(ids)
    return {
        ...document,
        layers: document.layers.map(layer =>
            set.has(layer.id) ? ({ ...layer, ...patch(layer) } as Layer) : layer
        ),
    }
}

/** How much of an arrow is its head. */
export function arrowHead(layer: Pick<ShapeLayer, 'width' | 'strokeWidth'>): number {
    return Math.min(layer.width, Math.max(12, layer.strokeWidth * 3.5))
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

/** Keep a JPEG only while the photo still covers the page without transparency. */
export function savesAsJpeg(document: ImageDocument, sourceType: string | null): boolean {
    const photo = basePhoto(document)
    return (
        sourceType === 'image/jpeg' &&
        photo !== null &&
        !photo.hidden &&
        photo.opacity === 1 &&
        photo.radius === 0 &&
        photo.soften === 0 &&
        photo.x <= 0 &&
        photo.y <= 0 &&
        photo.x + photo.width >= document.page.width &&
        photo.y + photo.height >= document.page.height
    )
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

function middleOf(layer: Layer, height: number): Point {
    return boxCenter({ ...layer, height })
}

/** Scales one layer uniformly, keeping its center at `center`. */
export function scaleLayer(layer: Layer, scale: number, height: number, center: Point): Layer {
    const angle = (layer.rotation * Math.PI) / 180
    const halfWidth = (layer.width * scale) / 2
    const halfHeight = (height * scale) / 2
    const placed = {
        x: center.x - (halfWidth * Math.cos(angle) - halfHeight * Math.sin(angle)),
        y: center.y - (halfWidth * Math.sin(angle) + halfHeight * Math.cos(angle)),
        width: layer.width * scale,
        ...scaleEffects(layer, scale),
    }
    if (layer.kind === 'text') return { ...layer, ...placed, ...scaledType(layer, scale) }
    if (layer.kind === 'vector' || layer.kind === 'drawing')
        return { ...layer, ...placed, height: layer.height * scale }
    if (layer.kind === 'path')
        return {
            ...layer,
            ...placed,
            height: layer.height * scale,
            strokeWidth: layer.strokeWidth * scale,
        }
    const shared = { ...placed, height: layer.height * scale, radius: layer.radius * scale }
    if (layer.kind === 'image') return { ...layer, ...shared }
    if (layer.kind === 'blur')
        return { ...layer, ...shared, amount: Math.max(2, layer.amount * scale) }
    return {
        ...layer,
        ...shared,
        strokeWidth: layer.strokeWidth * scale,
    }
}

export function scaledType(layer: TextLayer, scale: number) {
    return {
        fontSize: Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, layer.fontSize * scale)),
        outline: layer.outline && { ...layer.outline, width: layer.outline.width * scale },
    }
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
            const center = middleOf(layer, height)
            return scaleLayer(layer, scale, height, {
                x: (center.x / page.width) * next.width,
                y: (center.y / page.height) * next.height,
            })
        }),
    }
}

/**
 * Moves the edges of the page, as one pulls a frame: nothing in it moves or changes size.
 * `frame` is where the new page stands on the old one.
 */
export function framePage(document: ImageDocument, frame: Bounds): ImageDocument {
    const side = (value: number) =>
        Math.min(MAX_PAGE_SIZE, Math.max(MIN_PAGE_SIZE, Math.round(value)))
    const x = Math.round(frame.x)
    const y = Math.round(frame.y)
    const page = { ...document.page, width: side(frame.width), height: side(frame.height) }
    if (
        x === 0 &&
        y === 0 &&
        page.width === document.page.width &&
        page.height === document.page.height
    )
        return document
    return {
        ...document,
        page,
        layers: document.layers.map(layer => ({ ...layer, x: layer.x - x, y: layer.y - y })),
    }
}

/**
 * Applies an edited crop. When the image is the photo, the page becomes its frame, and
 * the objects stay over the same part of the picture.
 */
export function applyCrop(
    document: ImageDocument,
    layerId: string,
    { box, frame }: CropState,
    natural: Size,
    heightOf: (layer: Layer) => number
): ImageDocument {
    const crop = toCrop(frame, natural)
    const layer = document.layers.find(item => item.id === layerId)
    if (layer?.kind !== 'image') return document
    if (layer !== basePhoto(document))
        return {
            ...document,
            layers: document.layers.map(item =>
                item === layer ? { ...layer, ...box, crop } : item
            ),
        }
    // A page at the resolution of its photo stays there; one given a size keeps its scale.
    const before = visibleSize(layer, natural)
    const native = before.width === document.page.width && before.height === document.page.height
    const page = clampPage(native ? frame : box)
    const scale = page.width / box.width
    return {
        ...document,
        page: { ...document.page, ...page },
        layers: document.layers.map(item => {
            if (item === layer) return { ...layer, crop, x: 0, y: 0, ...page }
            const height = heightOf(item)
            const center = middleOf(item, height)
            return scaleLayer(item, scale, height, {
                x: (center.x - box.x) * scale,
                y: (center.y - box.y) * scale,
            })
        }),
    }
}

/** The size, in its own pixels, of the part of a picture that shows. */
export function visibleSize(layer: ImageLayer, natural: Size): Size {
    const { width, height } = toFrame(layer.crop, natural)
    return clampPage({ width, height })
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

/** Colors the document already uses, most recent object first. */
export function documentColors(document: ImageDocument): string[] {
    const colors = [...document.layers].reverse().flatMap(layer => {
        const own =
            layer.kind === 'text'
                ? [layer.color, layer.outline?.color, layer.background]
                : layer.kind === 'shape' || layer.kind === 'path'
                  ? [layer.fill, layer.stroke]
                  : layer.kind === 'drawing'
                    ? layer.strokes.map(stroke => (stroke.tool === 'eraser' ? null : stroke.color))
                    : []
        return own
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
        name: readName(value.name),
        groups: readGroups(value),
        shadow: readShadow(value.shadow),
        soften: number(value.soften, 0, 0, MAX_SOFTEN),
        grain: number(value.grain, 0, 0, 100),
    }
}

function readName(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim().slice(0, MAX_NAME).trim()
        : null
}

function readGroups(value: Fields): LayerGroup[] {
    // Before groups went inside one another, a layer only held the name of its own.
    if (typeof value.group === 'string' && value.group !== '')
        return [{ id: value.group, name: null }]
    const groups: LayerGroup[] = []
    for (const item of Array.isArray(value.groups) ? value.groups : []) {
        if (!isRecord(item) || typeof item.id !== 'string' || item.id === '') continue
        if (groups.some(({ id }) => id === item.id)) continue
        groups.push({ id: item.id, name: readName(item.name) })
    }
    return groups.slice(0, MAX_GROUP_DEPTH)
}

function readShadow(value: unknown): Shadow | null {
    const shade = isRecord(value) ? color(value.color) : null
    if (shade === null) return null
    const { x, y, blur } = value as Fields
    return {
        color: shade,
        x: number(x, 0, -MAX_SHADOW, MAX_SHADOW),
        y: number(y, 0, -MAX_SHADOW, MAX_SHADOW),
        blur: number(blur, 0, 0, MAX_SHADOW),
    }
}

function readCrop(value: unknown): Crop | null {
    if (!isRecord(value)) return null
    const crop = {
        x: number(value.x, 0.5, 0, 1),
        y: number(value.y, 0.5, 0, 1),
        width: number(value.width, 1, 0, 1),
        height: number(value.height, 1, 0, 1),
        angle: number(value.angle, 0, -180, 180),
        flip: value.flip === true,
    }
    return crop.width > 0 && crop.height > 0 ? crop : null
}

function readAdjustments(value: unknown): Adjustments {
    if (!isRecord(value)) return NO_ADJUSTMENTS
    const read = { ...NO_ADJUSTMENTS }
    for (const name of ADJUSTMENTS) read[name] = number(value[name], 0, adjustmentMin(name), 100)
    return read
}

const STROKES = ['pencil', 'brush', 'eraser'] as const

function readStroke(value: unknown): Stroke | null {
    if (!isRecord(value) || !Array.isArray(value.points)) return null
    const points = value.points.slice(0, MAX_STROKE_POINTS * 3).map(part => number(part, 0))
    points.length -= points.length % 3
    if (points.length === 0) return null
    return {
        tool: oneOf(value.tool, STROKES, 'pencil'),
        color: color(value.color) ?? '#000000',
        size: number(value.size, 8, 0.1, MAX_STROKE_SIZE * 10),
        points: points.map((part, index) =>
            index % 3 === 2 ? Math.min(1, Math.max(0, part)) : part
        ),
    }
}

const CAPS = ['round', 'butt', 'square'] as const
const JOINS = ['round', 'miter'] as const
const hundredth = (value: number) => Math.round(value * 100) / 100

function readPlace(value: unknown): Point | null {
    if (!isRecord(value) || !Number.isFinite(value.x) || !Number.isFinite(value.y)) return null
    const side = (part: unknown) => hundredth(number(part, 0, -MAX_PATH_REACH, MAX_PATH_REACH)) + 0
    return { x: side(value.x), y: side(value.y) }
}

/** The points of a path, or null when one of them cannot be read: a curve is not guessed. */
export function readPathPoints(value: unknown): PathPoint[] | null {
    if (!Array.isArray(value) || value.length > MAX_PATH_POINTS) return null
    const points: PathPoint[] = []
    for (const item of value) {
        const at = readPlace(item)
        if (at === null) return null
        const handle = (part: unknown) => {
            const read = readPlace(part)
            return read === null || (read.x === 0 && read.y === 0) ? null : read
        }
        points.push({ ...at, in: handle(item.in), out: handle(item.out) })
    }
    return points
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
            typeface: isFont(value.typeface) ? value.typeface : DEFAULT_FONT.id,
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
        return {
            ...shared,
            kind: 'image',
            assetId: value.assetId,
            height,
            radius,
            crop: readCrop(value.crop),
            adjustments: readAdjustments(value.adjustments),
        }
    }
    if (value.kind === 'vector') {
        const drawing = typeof value.svg === 'string' ? cleanSvg(value.svg) : null
        return drawing && { ...shared, kind: 'vector', height, svg: drawing.svg }
    }
    if (value.kind === 'drawing') {
        const strokes = (Array.isArray(value.strokes) ? value.strokes : [])
            .slice(0, MAX_STROKES)
            .map(readStroke)
            .filter(stroke => stroke !== null)
        const view = isRecord(value.view) ? value.view : {}
        return {
            ...shared,
            kind: 'drawing',
            height,
            view: {
                x: number(view.x, 0),
                y: number(view.y, 0),
                width: number(view.width, shared.width, 1),
                height: number(view.height, height, 1),
            },
            strokes,
        }
    }
    if (value.kind === 'path') {
        const points = readPathPoints(value.points)
        if (points === null || points.length < 2) return null
        const view = isRecord(value.view) ? value.view : {}
        const reach = (part: unknown) => number(part, 0, -MAX_PATH_REACH, MAX_PATH_REACH)
        const side = (part: unknown, fallback: number) =>
            number(part, Math.max(1, fallback), 1, MAX_PATH_REACH * 4)
        return {
            ...shared,
            kind: 'path',
            x: reach(shared.x),
            y: reach(shared.y),
            width: Math.min(MAX_PATH_REACH, shared.width),
            height: Math.min(MAX_PATH_REACH, height),
            view: {
                x: reach(view.x),
                y: reach(view.y),
                width: side(view.width, shared.width),
                height: side(view.height, height),
            },
            points,
            closed: value.closed === true,
            fill: color(value.fill),
            stroke: color(value.stroke),
            strokeWidth: number(value.strokeWidth, 4, 0, MAX_STROKE_SIZE),
            cap: oneOf(value.cap, CAPS, 'round'),
            join: oneOf(value.join, JOINS, 'round'),
        }
    }
    if (value.kind === 'blur')
        return {
            ...shared,
            kind: 'blur',
            height,
            radius,
            effect: oneOf(value.effect, ['blur', 'pixels'] as const, 'blur'),
            amount: number(value.amount, 20, 1, 400),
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
    const fonts: Record<string, string> = {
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
