import { boundsOf, type Bounds, type Point } from './geometry'
import {
    basePhoto,
    layerId,
    scaleLayer,
    type ImageDocument,
    type Layer,
    type LayerPatch,
    patchLayers,
} from './image-document'

/**
 * The order of the layers, and the groups in it. A group is only a name its members share: they
 * stay next to each other, so moving, hiding or copying one is doing it to each of them.
 */

export type LayerMove = 'forward' | 'backward' | 'front' | 'back'

/** The layer, with everything grouped with it. */
export function withGroup(document: ImageDocument, id: string): string[] {
    const group = document.layers.find(layer => layer.id === id)?.group
    return group == null
        ? [id]
        : document.layers.filter(layer => layer.group === group).map(layer => layer.id)
}

/** What is picked when these layers are pointed at. */
export function withGroups(document: ImageDocument, ids: readonly string[]): string[] {
    return [...new Set(ids.flatMap(id => withGroup(document, id)))]
}

/** The group these layers make up entirely, if they do. */
export function wholeGroup(document: ImageDocument, ids: readonly string[]): string | null {
    const picked = new Set(ids)
    const group = document.layers.find(layer => picked.has(layer.id))?.group ?? null
    if (group === null) return null
    const members = document.layers.filter(layer => layer.group === group)
    return members.length > 1 &&
        members.length === picked.size &&
        members.every(layer => picked.has(layer.id))
        ? group
        : null
}

/** Neighbours of one group, or a layer alone: what moves in the stack in one piece. */
function piecesOf(layers: readonly Layer[]): Layer[][] {
    const pieces: Layer[][] = []
    for (const layer of layers) {
        const last = pieces.at(-1)
        if (layer.group !== null && last?.[0]?.group === layer.group) last.push(layer)
        else pieces.push([layer])
    }
    return pieces
}

function shift<T>(items: readonly T[], moves: (item: T) => boolean, move: LayerMove): T[] {
    const moving = items.filter(moves)
    const rest = items.filter(item => !moves(item))
    if (move === 'front') return [...rest, ...moving]
    if (move === 'back') return [...moving, ...rest]
    const next = [...items]
    const step = move === 'forward' ? 1 : -1
    for (const item of step === 1 ? [...moving].reverse() : moving) {
        const index = next.indexOf(item)
        const other = next[index + step]
        if (other === undefined || moves(other)) continue
        next[index] = other
        next[index + step] = item
    }
    return next
}

/** Moves the given layers in the stack. The photo always stays underneath. */
export function reorder(
    document: ImageDocument,
    ids: ReadonlySet<string>,
    move: LayerMove
): ImageDocument {
    const photo = basePhoto(document)
    const layers = document.layers.filter(layer => layer !== photo)
    if (!layers.some(layer => ids.has(layer.id))) return document
    const picked = (layer: Layer) => ids.has(layer.id)
    const pieces = piecesOf(layers)
    // Part of a group moves inside it; whole pieces move among themselves.
    const inside = pieces.map(piece =>
        piece.some(picked) && !piece.every(picked) ? shift(piece, picked, move) : piece
    )
    const next = shift(inside, piece => piece.every(picked), move).flat()
    return { ...document, layers: photo ? [photo, ...next] : next }
}

/**
 * Puts layers just above another one, or at the bottom. A layer dropped among a group joins it,
 * and one taken out of its group leaves it; a group is never dropped inside another.
 */
export function placeAbove(
    document: ImageDocument,
    ids: readonly string[],
    under: string | null,
    /** The group it lands in, when whoever drops it knows; otherwise its neighbours tell. */
    into?: string | null
): ImageDocument {
    const photo = basePhoto(document)
    const picked = new Set(ids)
    const moving = document.layers.filter(layer => picked.has(layer.id) && layer !== photo)
    if (moving.length === 0 || (under !== null && picked.has(under))) return document
    const rest = document.layers.filter(layer => !moving.includes(layer))
    let index = under === null ? 0 : rest.findIndex(layer => layer.id === under) + 1
    if (photo) index = Math.max(1, index)
    const groupAround = () => {
        const below = rest[index - 1]?.group ?? null
        return below !== null && rest[index]?.group === below ? below : null
    }
    let placed = moving
    if (moving.length === 1) {
        const [layer] = moving as [Layer]
        const beside =
            layer.group !== null &&
            (rest[index - 1]?.group === layer.group || rest[index]?.group === layer.group)
        placed = [
            { ...layer, group: into === undefined ? (beside ? layer.group : groupAround()) : into },
        ]
    } else while (groupAround() !== null) index += 1
    return { ...document, layers: [...rest.slice(0, index), ...placed, ...rest.slice(index)] }
}

/** Makes one group of the layers, where the highest of them is. */
export function groupLayers(document: ImageDocument, ids: readonly string[]): ImageDocument {
    const photo = basePhoto(document)
    const picked = new Set(ids)
    const members = document.layers.filter(layer => picked.has(layer.id) && layer !== photo)
    if (members.length < 2) return document
    const group = layerId()
    const top = document.layers.indexOf(members.at(-1)!)
    const outside = (layers: readonly Layer[]) => layers.filter(layer => !members.includes(layer))
    // Above the rest of a group it takes a member from, so that one stays in one piece.
    let end = top + 1
    const from = members.at(-1)!.group
    while (from !== null && document.layers[end]?.group === from) end += 1
    return {
        ...document,
        layers: [
            ...outside(document.layers.slice(0, end)),
            ...members.map(layer => ({ ...layer, group })),
            ...outside(document.layers.slice(end)),
        ],
    }
}

export function ungroupLayers(document: ImageDocument, ids: readonly string[]): ImageDocument {
    const grouped = withGroups(document, ids)
    const some = document.layers.some(layer => layer.group !== null && grouped.includes(layer.id))
    return some ? patchLayers(document, grouped, () => ({ group: null })) : document
}

/** New layers from these, grouped among themselves as the originals were. */
export function copyLayers(layers: readonly Layer[], patch: (layer: Layer) => LayerPatch): Layer[] {
    const groups = new Map<string, string>()
    return layers.map(layer => {
        if (layer.group !== null && !groups.has(layer.group)) groups.set(layer.group, layerId())
        const group = layer.group === null ? null : groups.get(layer.group)!
        return { ...layer, ...patch(layer), id: layerId(), group } as Layer
    })
}

type HeightOf = (layer: Layer) => number

/** Scales several layers as one picture, from a fixed point. */
export function scaleLayers(
    layers: readonly Layer[],
    scale: number,
    from: Point,
    heightOf: HeightOf
): Layer[] {
    return layers.map(layer => {
        const height = heightOf(layer)
        const middle = centerOf(layer, height)
        return scaleLayer(layer, scale, height, {
            x: from.x + (middle.x - from.x) * scale,
            y: from.y + (middle.y - from.y) * scale,
        })
    })
}

/** Turns several layers as one picture, around a point. */
export function turnLayers(
    layers: readonly Layer[],
    degrees: number,
    around: Point,
    heightOf: HeightOf
): Layer[] {
    const angle = (degrees * Math.PI) / 180
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
    return layers.map(layer => {
        const height = heightOf(layer)
        const middle = centerOf(layer, height)
        const [dx, dy] = [middle.x - around.x, middle.y - around.y]
        return scaleLayer({ ...layer, rotation: layer.rotation + degrees }, 1, height, {
            x: around.x + dx * cos - dy * sin,
            y: around.y + dx * sin + dy * cos,
        })
    })
}

function centerOf(layer: Layer, height: number): Point {
    const angle = (layer.rotation * Math.PI) / 180
    const [half, tall] = [layer.width / 2, height / 2]
    return {
        x: layer.x + half * Math.cos(angle) - tall * Math.sin(angle),
        y: layer.y + half * Math.sin(angle) + tall * Math.cos(angle),
    }
}

export function layersBounds(layers: readonly Layer[], heightOf: HeightOf): Bounds {
    return boundsOf(layers.map(layer => ({ ...layer, height: heightOf(layer) })))
}
