import { FONTS } from './fonts'
import {
    clampPage,
    createBlankDocument,
    createDrawing,
    createImage,
    createPath,
    createShape,
    createText,
    createVector,
    createBlur,
    layerId,
    MAX_LAYERS,
    MAX_PATH_POINTS,
    parseDocument,
    readPathPoints,
    resizePage,
    type ImageDocument,
    type Layer,
    type Size,
} from './image-document'
import { fitPath } from './path'
import { groupLayers, renameLayers, reorder, ungroupLayers, type LayerMove } from './stack'
import { cleanSvg } from './svg'
import { splitVector } from './svg-layers'

/** Where a layer goes on its page, for who cannot see it: edges and middles instead of numbers. */
export interface Placement {
    readonly x?: 'left' | 'center' | 'right'
    readonly y?: 'top' | 'middle' | 'bottom'
    /** Space kept from the edges, in page pixels. */
    readonly margin?: number
}

type Fields = Readonly<Record<string, unknown>>

export type DesignChange =
    | {
          readonly do: 'add'
          readonly layer: Fields & { readonly kind: Layer['kind'] }
          readonly place?: Placement
          /** Takes the drawing of a vector layer apart at once, when it can be. */
          readonly split?: boolean
      }
    | {
          readonly do: 'set'
          readonly id: string
          readonly layer: Fields
          readonly place?: Placement
      }
    | { readonly do: 'place'; readonly id: string; readonly place: Placement }
    | { readonly do: 'remove'; readonly ids: readonly string[] }
    | { readonly do: 'order'; readonly ids: readonly string[]; readonly to: LayerMove }
    | { readonly do: 'group'; readonly ids: readonly string[]; readonly name?: string }
    | { readonly do: 'ungroup'; readonly ids: readonly string[] }
    /** Vector layers become the shapes, paths and texts they are made of. */
    | { readonly do: 'split'; readonly ids: readonly string[] }
    | {
          readonly do: 'page'
          readonly width?: number
          readonly height?: number
          /** Null for a transparent page. */
          readonly color?: string | null
          /** Moves the edges and leaves everything where it is, instead of scaling it. */
          readonly keepSizes?: boolean
      }

/** What is wrong, in words that let whoever asked put it right. */
export class DesignChangeError extends Error {
    constructor(
        /** The place of the change in the list. */
        readonly index: number,
        message: string
    ) {
        super(message)
    }
}

export interface ChangedDesign {
    readonly document: ImageDocument
    /** What was added, in order. */
    readonly added: readonly string[]
    /** Placements to settle with `placeLayers` once the texts are measured. */
    readonly places: readonly (readonly [id: string, place: Placement])[]
}

/** Whether what was read back says what was asked, field by field. */
function firstLost(asked: unknown, read: unknown, path = ''): string | null {
    if (asked === read) return null
    if (typeof asked === 'object' && asked !== null && !Array.isArray(asked)) {
        if (typeof read !== 'object' || read === null) return path
        for (const [name, value] of Object.entries(asked)) {
            const lost = firstLost(
                value,
                (read as Fields)[name],
                path === '' ? name : `${path}.${name}`
            )
            if (lost !== null) return lost
        }
        return null
    }
    const same =
        typeof asked === 'string' && asked.startsWith('#') && typeof read === 'string'
            ? asked.toLowerCase() === read
            : JSON.stringify(asked) === JSON.stringify(read)
    return same ? null : path
}

const HINTS: Readonly<Record<string, string>> = {
    color: 'a color is written #rrggbb or #rrggbbaa',
    fill: 'a color is written #rrggbb or #rrggbbaa, or null for none',
    stroke: 'a color is written #rrggbb or #rrggbbaa, or null for none',
    background: 'a color is written #rrggbb or #rrggbbaa, or null for none',
    typeface: `one of ${FONTS.map(({ id }) => id).join(', ')}`,
    align: 'left, center or right',
    shape: 'rect, ellipse, line or arrow',
    effect: 'blur or pixels',
    cap: 'round, butt or square',
    join: 'round or miter',
    strokes:
        'each has a tool (pencil, brush or eraser), a color, a size and points written x, y, share of the size from 0 to 1, one after the other',
}

/** Puts fields on a layer the way a stored document is read, and refuses what that would change. */
function written(layer: Layer, fields: Fields, index: number): Layer {
    // Groups are made and undone by changes of their own, which keep their members together.
    const { id: _id, kind: _kind, groups: _groups, ...given } = fields
    const asked: Record<string, unknown> = { ...given }
    // A text is as tall as its lines. Whoever gives it a height, often one read here, loses nothing.
    if (layer.kind === 'text') delete asked.height
    // Narrower than a letter, it would stand as a column of letters.
    const size = typeof asked.fontSize === 'number' ? asked.fontSize : 0
    if (
        layer.kind === 'text' &&
        typeof asked.width === 'number' &&
        asked.width < Math.max(size || layer.fontSize, 1)
    )
        delete asked.width
    if (typeof asked.svg === 'string') {
        const drawing = cleanSvg(asked.svg)
        if (drawing === null)
            throw new DesignChangeError(
                index,
                'svg is not a drawing that can be read, or is too large'
            )
        asked.svg = drawing.svg
    }
    if (layer.kind === 'path' && asked.points !== undefined) {
        const points = readPathPoints(asked.points)
        if (points === null || points.length < 2)
            throw new DesignChangeError(
                index,
                `points cannot be read: 2 to ${MAX_PATH_POINTS} of them, each with x and y, and in and out for the handles of a curve, given from the point, or null`
            )
        asked.points = points
    }
    // A text given a width wraps in it.
    if (layer.kind === 'text' && asked.width !== undefined && asked.autoWidth === undefined)
        asked.autoWidth = false
    const read = parseDocument({
        ...createBlankDocument(),
        layers: [{ ...layer, ...asked }],
    })?.layers[0]
    if (read === undefined)
        throw new DesignChangeError(
            index,
            layer.kind === 'vector'
                ? 'a vector layer needs svg, the whole drawing as text, beside its kind'
                : 'the layer is not readable'
        )
    const unknown = Object.keys(asked).find(name => !(name in read))
    if (unknown !== undefined)
        throw new DesignChangeError(index, `a ${layer.kind} layer has no ${unknown}`)
    const lost = firstLost(asked, read)
    if (lost !== null) {
        const hint = HINTS[lost.split('.').at(-1)!]
        throw new DesignChangeError(
            index,
            `${lost} cannot be ${JSON.stringify(asked[lost.split('.')[0]!])}${hint ? `: ${hint}` : ''}`
        )
    }
    // Its box follows its points. A box asked for is what they are then stretched to.
    if (read.kind !== 'path' || asked.points === undefined || asked.view !== undefined) return read
    const fitted = fitPath(layer.kind === 'path' ? { ...read, ...boxOf(layer) } : read)
    return {
        ...fitted,
        ...Object.fromEntries(
            ['x', 'y', 'width', 'height']
                .filter(name => asked[name] !== undefined)
                .map(name => [name, read[name as 'x']])
        ),
    }
}

const boxOf = ({ x, y, width, height }: Layer & Size) => ({ x, y, width, height })

function madeFrom(fields: Fields & { readonly kind: Layer['kind'] }, page: Size): Layer {
    const share = Math.round(Math.min(page.width, page.height) / 3)
    switch (fields.kind) {
        case 'text':
            return createText({ fontSize: Math.round(page.width / 15), color: '#111111' })
        case 'image':
            return createImage(String(fields.assetId ?? ''), { width: share, height: share })
        case 'vector': {
            const drawing = typeof fields.svg === 'string' ? cleanSvg(fields.svg) : null
            const ratio = drawing === null ? 1 : drawing.height / drawing.width
            return createVector(drawing?.svg ?? '', { width: share, height: share * ratio })
        }
        case 'drawing':
            // Its units are page pixels: strokes are written where they show.
            return createDrawing([], { x: 0, y: 0, width: page.width, height: page.height })
        case 'path':
            return createPath([], { x: 0, y: 0, width: page.width, height: page.height })
        case 'blur':
            return createBlur(page)
        case 'shape':
            return createShape('rect', '#2563eb', { width: share, height: share })
    }
}

/** The layers by what they show, for who asked for one that is not there. */
const layerNames = ({ layers }: ImageDocument) =>
    layers.length === 0
        ? 'none'
        : layers
              .map(layer => {
                  const shown = layer.name ?? (layer.kind === 'text' ? layer.text : null)
                  const words = shown?.replace(/\s+/gu, ' ').trim().slice(0, 40)
                  return `${layer.id} (${layer.kind}${words ? ` "${words}"` : ''})`
              })
              .join(', ')

/** A text in the middle of the page is there on purpose: other words leave it there. */
const staysCentered = (layer: Layer, fields: Fields, page: Size) =>
    layer.kind === 'text' &&
    layer.autoWidth &&
    fields.x === undefined &&
    fields.width === undefined &&
    Math.abs(layer.x + layer.width / 2 - page.width / 2) <= 2

/** Applies changes in order. All of them, or none: the first that is wrong is an error. */
export function applyChanges(
    document: ImageDocument,
    changes: readonly DesignChange[],
    heightOf: (layer: Layer) => number
): ChangedDesign {
    const added: string[] = []
    const places: [string, Placement][] = []
    let now = document
    changes.forEach((change, index) => {
        const known = (ids: readonly string[]) => {
            const missing = ids.find(id => !now.layers.some(layer => layer.id === id))
            if (missing !== undefined)
                throw new DesignChangeError(
                    index,
                    `no layer has the id ${missing}. The layers are ${layerNames(now)}`
                )
        }
        switch (change.do) {
            case 'add': {
                if (now.layers.length >= MAX_LAYERS)
                    throw new DesignChangeError(index, `a design has at most ${MAX_LAYERS} layers`)
                const base = { ...madeFrom(change.layer, now.page), id: layerId() }
                const layer = written(base, change.layer, index)
                now = { ...now, layers: [...now.layers, layer] }
                if (change.split && layer.kind === 'vector') {
                    if (change.place) now = placeLayers(now, [[layer.id, change.place]], heightOf)
                    const apart = splitVector(now, layer.id)
                    if (apart !== null) now = apart.document
                    added.push(...(apart?.ids ?? [layer.id]))
                    return
                }
                added.push(layer.id)
                if (change.place) places.push([layer.id, change.place])
                return
            }
            case 'set': {
                known([change.id])
                const before = now.layers.find(({ id }) => id === change.id)!
                now = {
                    ...now,
                    layers: now.layers.map(layer =>
                        layer.id === change.id ? written(layer, change.layer, index) : layer
                    ),
                }
                if (change.place) places.push([change.id, change.place])
                else if (staysCentered(before, change.layer, now.page))
                    places.push([change.id, { x: 'center' }])
                return
            }
            case 'place':
                known([change.id])
                places.push([change.id, change.place])
                return
            case 'remove':
                known(change.ids)
                now = {
                    ...now,
                    layers: now.layers.filter(layer => !change.ids.includes(layer.id)),
                }
                return
            case 'order':
                known(change.ids)
                now = reorder(now, new Set(change.ids), change.to)
                return
            case 'group':
                known(change.ids)
                now = groupLayers(now, change.ids)
                if (change.name !== undefined) now = renameLayers(now, change.ids, change.name)
                return
            case 'ungroup':
                known(change.ids)
                now = ungroupLayers(now, change.ids)
                return
            case 'split':
                known(change.ids)
                for (const id of change.ids) {
                    const settled = places.filter(([placed]) => placed === id)
                    const apart = splitVector(placeLayers(now, settled, heightOf), id)
                    if (apart === null)
                        throw new DesignChangeError(
                            index,
                            `${id} cannot be taken apart: only a vector layer can, when it is not see-through, has no effect, and is made of more than one gradient or picture`
                        )
                    now = apart.document
                    added.push(...apart.ids)
                }
                return
            case 'page': {
                const size = {
                    width: change.width ?? now.page.width,
                    height: change.height ?? now.page.height,
                }
                const page = clampPage(size)
                if (page.width !== size.width || page.height !== size.height)
                    throw new DesignChangeError(
                        index,
                        'a page is 16 to 4096 whole pixels on each side'
                    )
                if (page.width !== now.page.width || page.height !== now.page.height)
                    now = change.keepSizes
                        ? { ...now, page: { ...now.page, ...page } }
                        : resizePage(now, page, heightOf)
                if (change.color === undefined) return
                const read = parseDocument({ ...now, page: { ...now.page, color: change.color } })!
                if (firstLost(change.color, read.page.color) !== null)
                    throw new DesignChangeError(
                        index,
                        `color cannot be ${JSON.stringify(change.color)}: ${HINTS.color}, or null`
                    )
                now = read
            }
        }
    })
    return { document: now, added, places }
}

/** Settles placements, now that the size of every layer is known. */
export function placeLayers(
    document: ImageDocument,
    places: ChangedDesign['places'],
    heightOf: (layer: Layer) => number
): ImageDocument {
    const { page } = document
    // A later placement can change one axis without touching the other one's margin.
    const horizontal = new Map(places.filter(([, place]) => place.x !== undefined))
    const vertical = new Map(places.filter(([, place]) => place.y !== undefined))
    const defaultMargin = Math.round(Math.min(page.width, page.height) / 15)
    return {
        ...document,
        layers: document.layers.map(layer => {
            const across = horizontal.get(layer.id)
            const down = vertical.get(layer.id)
            if (!across && !down) return layer
            const marginX = across?.margin ?? defaultMargin
            const marginY = down?.margin ?? defaultMargin
            const height = heightOf(layer)
            const x = {
                left: marginX,
                center: (page.width - layer.width) / 2,
                right: page.width - marginX - layer.width,
            }
            const y = {
                top: marginY,
                middle: (page.height - height) / 2,
                bottom: page.height - marginY - height,
            }
            return {
                ...layer,
                ...(across?.x === undefined ? {} : { x: Math.round(x[across.x]) }),
                ...(down?.y === undefined ? {} : { y: Math.round(y[down.y]) }),
            }
        }),
    }
}
