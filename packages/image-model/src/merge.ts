import type { ImageDocument, Layer } from './image-document'

const same = (one: unknown, other: unknown) =>
    one === other || JSON.stringify(one) === JSON.stringify(other)

/** Each field as whoever changed it left it. Changed by both, it stays as it is here. */
function mergeFields<T extends object>(base: T, mine: T, theirs: T): T {
    const merged = { ...theirs }
    for (const name of Object.keys(mine) as (keyof T)[])
        if (!same(base[name], mine[name])) merged[name] = mine[name]
    return merged
}

/** The layers of `from` that `into` lacks, each put back above the one it stood on. */
function weave(into: readonly Layer[], from: readonly Layer[]): Layer[] {
    const woven = [...into]
    from.forEach((layer, index) => {
        if (woven.some(({ id }) => id === layer.id)) return
        const under = index === 0 ? -1 : woven.findIndex(({ id }) => id === from[index - 1]!.id)
        woven.splice(under + 1, 0, layer)
    })
    return woven
}

/**
 * One document out of two that were changed apart, starting from `base`: what is open here, and
 * what someone else saved meanwhile. A layer deleted on one side and changed on the other stays.
 */
export function mergeDocuments(
    base: ImageDocument,
    mine: ImageDocument,
    theirs: ImageDocument
): ImageDocument {
    if (same(base, mine)) return theirs
    const byId = (document: ImageDocument) =>
        new Map(document.layers.map(layer => [layer.id, layer]))
    const [before, here, there] = [byId(base), byId(mine), byId(theirs)]
    const kept = ({ id }: Layer, other: ReadonlyMap<string, Layer>, own: Layer) =>
        other.has(id) || !same(before.get(id), own)
    const left = mine.layers.filter(layer => kept(layer, there, layer))
    const right = theirs.layers.filter(layer => kept(layer, here, layer))
    const order = (layers: readonly Layer[]) =>
        layers
            .filter(({ id }) => before.has(id) && here.has(id) && there.has(id))
            .map(({ id }) => id)
    // Whoever moved layers up or down decides; when both did, what is open here.
    const moved = !same(order(base.layers), order(mine.layers))
    const layers = (moved ? weave(left, right) : weave(right, left)).map(({ id }) => {
        const [old, own, other] = [before.get(id), here.get(id), there.get(id)]
        if (own === undefined) return other!
        if (other === undefined || old === undefined) return own
        return mergeFields<Layer>(old, own, other)
    })
    return { ...theirs, page: mergeFields(base.page, mine.page, theirs.page), layers }
}
