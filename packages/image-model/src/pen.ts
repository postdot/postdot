import type { Point } from './geometry'
import type { HistoryStore } from './history'
import { patchLayers, type ImageDocument, type PathLayer, type PathPoint } from './image-document'
import { isSmooth, pagePath, pathFromShape, withJoint, withPagePath } from './path'

const pathIn = (document: ImageDocument, id: string | undefined): PathLayer | null => {
    const layer = document.layers.find(item => item.id === id)
    return layer?.kind === 'path' && !layer.hidden && !layer.locked ? layer : null
}

/** What the pen is at: the path it draws, and the one whose points are open. */
export interface PenState {
    readonly drawing: { readonly id: string; readonly before: ImageDocument } | null
    readonly shaping: { readonly id: string; readonly picked: readonly number[] } | null
}

export const PEN_AT_REST: PenState = { drawing: null, shaping: null }

/**
 * The path being drawn, or the one whose points are being moved. The document holds the path from
 * its first point on: each point is a step of the history, and undoing takes them back one by one.
 * Whoever shows the editor keeps the state, and asks again each time it or the document changes.
 */
export function penOf(
    history: HistoryStore<ImageDocument>,
    { drawing, shaping }: PenState,
    setState: (change: (now: PenState) => PenState) => void
) {
    const setDrawing = (next: PenState['drawing']) => setState(now => ({ ...now, drawing: next }))
    const setShaping = (next: PenState['shaping']) => setState(now => ({ ...now, shaping: next }))
    const draft = pathIn(history.read(), drawing?.id)
    const shaped = pathIn(history.read(), shaping?.id)
    // Undoing can leave fewer points than were picked.
    const picked = shaped
        ? shaping!.picked.filter(index => index < shaped.points.length)
        : ([] as number[])

    const drop = (id: string) =>
        history.update(current => ({
            ...current,
            layers: current.layers.filter(layer => layer.id !== id),
        }))

    /** Changes the points of the path being shaped, given on the page. */
    const change = (
        next: (points: PathPoint[], layer: PathLayer) => readonly PathPoint[],
        key?: string
    ) =>
        history.apply(
            current =>
                patchLayers(current, shaped ? [shaped.id] : [], layer =>
                    layer.kind === 'path' ? withPagePath(layer, next(pagePath(layer), layer)) : {}
                ),
            key && shaped ? `${key} ${shaped.id}` : undefined
        )

    /** Keeps what is drawn as it is. A point alone is not a path, and leaves no trace. */
    function finish() {
        if (drawing === null) return
        setDrawing(null)
        const layer = pathIn(history.read(), drawing.id)
        if (layer === null || layer.points.length > 1) return
        if (pathIn(drawing.before, drawing.id)) drop(drawing.id)
        else history.rewind(drawing.before)
    }

    return {
        draft,
        /** Draws on from the last point of this path, or from a first one about to be added. */
        begin: (id: string, before: ImageDocument) => setDrawing({ id, before }),
        finish,
        /** Takes the last point back. */
        shorten() {
            if (draft === null) return
            if (draft.points.length < 2) return finish()
            history.update(current =>
                patchLayers(current, [draft.id], layer =>
                    layer.kind === 'path' ? withPagePath(layer, pagePath(layer).slice(0, -1)) : {}
                )
            )
        },

        shaped,
        picked,
        /** Opens the points of a path. A shape becomes one. */
        shape(id: string) {
            history.update(current => {
                const layer = current.layers.find(item => item.id === id)
                return layer?.kind === 'shape'
                    ? patchLayers(current, [id], () => pathFromShape(layer))
                    : current
            })
            setShaping({ id, picked: [] })
        },
        leave: () => setShaping(null),
        pick: (points: readonly number[]) =>
            setState(now => ({
                ...now,
                shaping: now.shaping && {
                    ...now.shaping,
                    picked: [...points].sort((a, b) => a - b),
                },
            })),
        removePicked() {
            if (shaped === null || picked.length === 0) return
            setShaping({ id: shaped.id, picked: [] })
            if (shaped.points.length - picked.length < 2) {
                setShaping(null)
                drop(shaped.id)
                return
            }
            change(points => points.filter((_, index) => !picked.includes(index)))
        },
        move: (by: Point, key: string) =>
            change(
                points =>
                    points.map((point, index) =>
                        picked.includes(index)
                            ? { ...point, x: point.x + by.x, y: point.y + by.y }
                            : point
                    ),
                key
            ),
        place: (index: number, to: Partial<Point>, key: string) =>
            change(
                points => points.map((point, at) => (at === index ? { ...point, ...to } : point)),
                key
            ),
        join: (points: readonly number[], smooth: boolean) =>
            change((all, layer) =>
                points.reduce((now, index) => withJoint(now, layer.closed, index, smooth), all)
            ),
        /** Whether every picked point is smooth, or a corner; null when they differ. */
        smooth(): boolean | null {
            if (shaped === null || picked.length === 0) return null
            const found = new Set(picked.map(index => isSmooth(shaped.points[index]!)))
            return found.size === 1 ? [...found][0]! : null
        },
    }
}

/** What the line does at the picked points: a corner, smooth, or bent on each side by itself. */
export type Joint = 'corner' | 'smooth' | 'apart'

export function jointOf({ shaped, picked, smooth }: Pen): Joint | null {
    const kind = smooth()
    if (kind !== false || shaped === null) return kind === true ? 'smooth' : null
    const bent = picked.filter(index => {
        const { in: before, out: after } = shaped.points[index]!
        return before !== null && after !== null
    })
    if (bent.length === 0) return 'corner'
    return bent.length === picked.length ? 'apart' : null
}

export type Pen = ReturnType<typeof penOf>
