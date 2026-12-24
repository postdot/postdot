import { boundsOf, type Bounds, type Point } from './geometry'
import {
    basePhoto,
    layerId,
    MAX_GROUP_DEPTH,
    MAX_NAME,
    scaleLayer,
    type ImageDocument,
    type Layer,
    type LayerGroup,
    type LayerPatch,
    patchLayers,
} from './image-document'

/**
 * The order of the layers, and the groups in it. A group is only something its members share: they
 * stay next to each other, so moving, hiding or copying one is doing it to each of them. Groups go
 * inside one another, and a layer says which it is in, from the widest to its own.
 */

export type LayerMove = 'forward' | 'backward' | 'front' | 'back'

type Path = readonly LayerGroup[]

const paths = new WeakMap<readonly Layer[], ReadonlyMap<string, Path>>()

/**
 * The groups each layer is in. One that holds a single thing groups nothing, as when the rest of
 * it was deleted: it does not count.
 */
export function groupsOf({ layers }: Pick<ImageDocument, 'layers'>): ReadonlyMap<string, Path> {
    const known = paths.get(layers)
    if (known) return known
    const sizes = new Map<string, number>()
    for (const { groups } of layers)
        for (const { id } of groups) sizes.set(id, (sizes.get(id) ?? 0) + 1)
    const read = new Map(
        layers.map(({ id, groups }) => [
            id,
            groups.filter((group, index) => {
                const size = sizes.get(group.id)!
                const inner = groups[index + 1]
                return size > 1 && (inner === undefined || sizes.get(inner.id)! < size)
            }),
        ])
    )
    paths.set(layers, read)
    return read
}

const membersOf = (document: ImageDocument, group: string): string[] =>
    [...groupsOf(document)]
        .filter(([, path]) => path.some(({ id }) => id === group))
        .map(([id]) => id)

const isSame = (ids: readonly string[], picked: ReadonlySet<string>) =>
    ids.length === picked.size && ids.every(id => picked.has(id))

/** The groups all these paths begin with. */
function shared(list: readonly Path[]): Path {
    const [first = [], ...rest] = list
    const end = first.findIndex((group, index) => rest.some(path => path[index]?.id !== group.id))
    return end === -1 ? first : first.slice(0, end)
}

/** The group these layers make up entirely, if they do. */
export function wholeGroup(document: ImageDocument, ids: readonly string[]): LayerGroup | null {
    const picked = new Set(ids)
    const all = groupsOf(document)
    const group = shared([...picked].map(id => all.get(id) ?? [])).at(-1)
    return group !== undefined && isSame(membersOf(document, group.id), picked) ? group : null
}

/** The groups around what is picked. A whole group is picked from outside it. */
export function groupsAround(document: ImageDocument, ids: readonly string[]): Path {
    if (ids.length === 0) return []
    const all = groupsOf(document)
    const path = shared(ids.map(id => all.get(id) ?? []))
    return wholeGroup(document, ids) === null ? path : path.slice(0, -1)
}

/** What the layer is part of, seen from inside that many groups: a group, or itself. */
export function pieceAt(document: ImageDocument, id: string, depth: number): string[] {
    const group = groupsOf(document).get(id)?.[depth]
    return group === undefined ? [id] : membersOf(document, group.id)
}

/** The layer, with everything grouped with it. */
export const withGroup = (document: ImageDocument, id: string): string[] => pieceAt(document, id, 0)

/** What is picked when these layers are pointed at. */
export function withGroups(document: ImageDocument, ids: readonly string[]): string[] {
    return [...new Set(ids.flatMap(id => withGroup(document, id)))]
}

/**
 * What pressing a layer picks while others are: something at the same level when it is in the
 * same group, and otherwise the widest thing that does not hold them both.
 */
export function pickBeside(
    document: ImageDocument,
    picked: readonly string[],
    id: string
): string[] {
    return pieceAt(document, id, depthBeside(document, picked, id))
}

/** How deep in the groups a press on a layer looks, while others are picked. */
export function depthBeside(document: ImageDocument, picked: readonly string[], id: string) {
    return shared([groupsAround(document, picked), groupsOf(document).get(id) ?? []]).length
}

/** What a second press on a picked group picks: the part of it that was pressed. */
export function pickInside(document: ImageDocument, picked: readonly string[], id: string) {
    return pieceAt(document, id, groupsAround(document, picked).length + 1)
}

/** What moves in one piece, seen from inside that many groups: a layer, or a whole group. */
function piecesOf(layers: readonly Layer[], all: ReadonlyMap<string, Path>, depth: number) {
    const pieces: { group: LayerGroup | undefined; layers: Layer[] }[] = []
    for (const layer of layers) {
        const group = all.get(layer.id)?.[depth]
        const last = pieces.at(-1)
        if (group !== undefined && last?.group?.id === group.id) last.layers.push(layer)
        else pieces.push({ group, layers: [layer] })
    }
    return pieces
}

export interface StackRow {
    /** The id of the group, or of the layer. */
    readonly key: string
    /** Top first. A group stands for all its members. */
    readonly layers: readonly Layer[]
    readonly group: LayerGroup | null
    /** The groups it is in. */
    readonly path: Path
}

/** The stack as a list, top first, with what is in a group under its own row unless it is closed. */
export function stackRows(document: ImageDocument, closed: ReadonlySet<string>): StackRow[] {
    const all = groupsOf(document)
    const under = (layers: readonly Layer[], path: Path): StackRow[] =>
        piecesOf(layers, all, path.length).flatMap(({ group, layers: members }) => {
            if (group === undefined)
                return [{ key: members[0]!.id, layers: members, group: null, path }]
            const row = { key: group.id, layers: members, group, path }
            return closed.has(group.id) ? [row] : [row, ...under(members, [...path, group])]
        })
    return under([...document.layers].reverse(), [])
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
    const all = groupsOf(document)
    const picked = (layer: Layer) => ids.has(layer.id)
    // Part of a group moves inside it; whole pieces move among themselves.
    const moved = (within: readonly Layer[], depth: number): Layer[] => {
        const pieces = piecesOf(within, all, depth).map(piece =>
            piece.layers.some(picked) && !piece.layers.every(picked)
                ? moved(piece.layers, depth + 1)
                : piece.layers
        )
        return shift(pieces, piece => piece.every(picked), move).flat()
    }
    const next = moved(layers, 0)
    return { ...document, layers: photo ? [photo, ...next] : next }
}

/**
 * Puts layers just above another one, or at the bottom. What is dropped among a group joins it,
 * and what is taken out of its group leaves it.
 */
export function placeAbove(
    document: ImageDocument,
    ids: readonly string[],
    under: string | null,
    /** The groups it lands in, when whoever drops it knows; otherwise its neighbors tell. */
    into?: readonly LayerGroup[]
): ImageDocument {
    const photo = basePhoto(document)
    const picked = new Set(ids)
    const moving = document.layers.filter(layer => picked.has(layer.id) && layer !== photo)
    if (moving.length === 0 || (under !== null && picked.has(under))) return document
    const all = groupsOf(document)
    const pathOf = (layer: Layer | undefined) => (layer ? all.get(layer.id)! : [])
    const rest = document.layers.filter(layer => !moving.includes(layer))
    let index = under === null ? 0 : rest.findIndex(layer => layer.id === under) + 1
    if (photo) index = Math.max(1, index)
    const own = groupsAround(
        document,
        moving.map(({ id }) => id)
    )
    const [below, above] = [pathOf(rest[index - 1]), pathOf(rest[index])]
    // At the edge of its own group, it is still in it.
    const beside = [below, above].some(
        path => own.length > 0 && path[own.length - 1]?.id === own.at(-1)!.id
    )
    const path = into ?? (beside ? own : shared([below, above]))
    const placed = moving.map(layer => ({
        ...layer,
        groups: [...path, ...pathOf(layer).slice(own.length)],
    }))
    if (placed.some(({ groups }) => groups.length > MAX_GROUP_DEPTH)) return document
    return { ...document, layers: [...rest.slice(0, index), ...placed, ...rest.slice(index)] }
}

/** Makes one group of the layers, where the highest of them is. Whole groups go in it as they are. */
export function groupLayers(
    document: ImageDocument,
    ids: readonly string[],
    name: string | null = null
): ImageDocument {
    const photo = basePhoto(document)
    const picked = new Set(ids)
    const members = document.layers.filter(layer => picked.has(layer.id) && layer !== photo)
    const memberIds = members.map(({ id }) => id)
    if (members.length < 2 || wholeGroup(document, memberIds) !== null) return document
    const all = groupsOf(document)
    const around = groupsAround(document, memberIds)
    const made = { id: layerId(), name }
    const grouped = members.map(layer => ({
        ...layer,
        groups: [
            ...around,
            made,
            ...all
                .get(layer.id)!
                .slice(around.length)
                .filter(({ id }) => membersOf(document, id).every(member => picked.has(member))),
        ],
    }))
    if (grouped.some(({ groups }) => groups.length > MAX_GROUP_DEPTH)) return document
    // Above the whole piece the highest is part of, so that no group is cut in two.
    const last = new Set(pieceAt(document, memberIds.at(-1)!, around.length))
    const end = document.layers.reduce(
        (after, layer, index) => (last.has(layer.id) ? index + 1 : after),
        0
    )
    const outside = (layers: readonly Layer[]) => layers.filter(layer => !members.includes(layer))
    return {
        ...document,
        layers: [
            ...outside(document.layers.slice(0, end)),
            ...grouped,
            ...outside(document.layers.slice(end)),
        ],
    }
}

/** The groups that ungrouping these layers takes apart: those picked, or the one they are in. */
function dissolved(document: ImageDocument, ids: readonly string[]): string[] {
    const around = groupsAround(document, ids)
    const all = groupsOf(document)
    const picked = new Set(ids)
    const inside = ids
        .map(id => all.get(id)?.[around.length]?.id)
        .filter(id => id !== undefined)
        .filter(id => membersOf(document, id).every(member => picked.has(member)))
    if (inside.length > 0) return [...new Set(inside)]
    const own = around.at(-1) ?? ids.map(id => all.get(id)?.at(-1)).find(Boolean)
    return own === undefined ? [] : [own.id]
}

export const canUngroup = (document: ImageDocument, ids: readonly string[]): boolean =>
    dissolved(document, ids).length > 0

/** Takes one level of groups apart. The groups inside stay. */
export function ungroupLayers(document: ImageDocument, ids: readonly string[]): ImageDocument {
    const gone = dissolved(document, ids)
    if (gone.length === 0) return document
    return {
        ...document,
        layers: document.layers.map(layer => ({
            ...layer,
            groups: layer.groups.filter(({ id }) => !gone.includes(id)),
        })),
    }
}

/** Gives a name to the group these layers make up, or to each of them. Empty takes it away. */
export function renameLayers(
    document: ImageDocument,
    ids: readonly string[],
    typed: string
): ImageDocument {
    const name = typed.trim().slice(0, MAX_NAME).trim() || null
    const group = wholeGroup(document, ids)
    if (group === null) return patchLayers(document, ids, () => ({ name }))
    return patchLayers(document, ids, layer => ({
        groups: layer.groups.map(item => (item.id === group.id ? { ...item, name } : item)),
    }))
}

/** New layers from these, grouped among themselves as the originals were. */
export function copyLayers(layers: readonly Layer[], patch: (layer: Layer) => LayerPatch): Layer[] {
    const made = new Map<string, string>()
    const copyOf = (id: string) => {
        if (!made.has(id)) made.set(id, layerId())
        return made.get(id)!
    }
    const all = groupsOf({ layers: [...layers] })
    return layers.map(
        layer =>
            ({
                ...layer,
                ...patch(layer),
                id: layerId(),
                groups: all.get(layer.id)!.map(group => ({ ...group, id: copyOf(group.id) })),
            }) as Layer
    )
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

/**
 * Lines layers up along an axis: 0 is the start, 0.5 the middle and 1 the end. One object lines
 * up with the page, and several with each other. A group is one object.
 */
export function alignLayers(
    document: ImageDocument,
    ids: readonly string[],
    axis: 'x' | 'y',
    share: number,
    heightOf: HeightOf
): ImageDocument {
    const picked = new Set(ids)
    const layers = document.layers.filter(layer => picked.has(layer.id))
    const pieces = piecesOf(layers, groupsOf(document), groupsAround(document, ids).length)
    if (pieces.length === 0) return document
    const side = axis === 'x' ? 'width' : 'height'
    const frame =
        pieces.length === 1 ? { x: 0, y: 0, ...document.page } : layersBounds(layers, heightOf)
    const by = new Map(
        pieces
            .filter(piece => !piece.layers.some(layer => layer.locked))
            .flatMap(piece => {
                const bounds = layersBounds(piece.layers, heightOf)
                const to = frame[axis] + (frame[side] - bounds[side]) * share
                return piece.layers.map(({ id }) => [id, to - bounds[axis]] as const)
            })
    )
    return patchLayers(document, [...by.keys()], layer => ({
        [axis]: layer[axis] + by.get(layer.id)!,
    }))
}
