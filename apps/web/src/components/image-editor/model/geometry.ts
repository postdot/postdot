/**
 * Pure geometry for selecting and transforming boxes on the page. Interaction
 * follows Figma: resize from the corners and edges, rotate from just outside a
 * corner, around the center of the box.
 */

export type RotationCorner = 'top-left' | 'top-right' | 'bottom-right' | 'bottom-left'

export type ResizeHandle = RotationCorner | 'top' | 'right' | 'bottom' | 'left'

export interface PlacedBox {
    x: number
    y: number
    width: number
    height: number
    rotation: number
}

/** Outward diagonal angle of each corner, in screen degrees (clockwise from east). */
const CORNER_OUTWARD_DEG: Record<RotationCorner, number> = {
    'top-left': -135,
    'top-right': -45,
    'bottom-right': 45,
    'bottom-left': 135,
}

export function normalizeDegrees(degrees: number): number {
    if (!Number.isFinite(degrees)) return 0
    const wrapped = ((((degrees + 180) % 360) + 360) % 360) - 180
    return wrapped === -180 ? 180 : wrapped + 0
}

export function snapRotationDegrees(degrees: number, step = 15): number {
    return normalizeDegrees(Math.round(degrees / step) * step)
}

function toRadians(degrees: number): number {
    return (degrees * Math.PI) / 180
}

function toDegrees(radians: number): number {
    return (radians * 180) / Math.PI
}

/** Clockwise angle of a document point seen from the box center (Konva convention). */
export function pointerAngleDeg(
    center: { x: number; y: number },
    pointer: { x: number; y: number }
): number {
    return toDegrees(Math.atan2(pointer.y - center.y, pointer.x - center.x))
}

export function boxCenter(box: PlacedBox): { x: number; y: number } {
    const rad = toRadians(box.rotation)
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const cx = box.width / 2
    const cy = box.height / 2
    return { x: box.x + cx * cos - cy * sin, y: box.y + cx * sin + cy * cos }
}

/** Rotation reached by dragging the pointer around the center, optionally snapped. */
export function rotationForPointer(
    center: { x: number; y: number },
    pointer: { x: number; y: number },
    startPointerAngleDeg: number,
    startRotationDeg: number,
    snap: boolean
): number {
    const delta = normalizeDegrees(pointerAngleDeg(center, pointer) - startPointerAngleDeg)
    const raw = normalizeDegrees(startRotationDeg + delta)
    return snap ? snapRotationDegrees(raw) : raw
}

/** Same box with a new rotation, origin recomputed so the center does not move. */
export function rotatePlacedBox(box: PlacedBox, rotationDeg: number): PlacedBox {
    const center = boxCenter(box)
    const rad = toRadians(rotationDeg)
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const cx = box.width / 2
    const cy = box.height / 2
    return {
        x: center.x - (cx * cos - cy * sin),
        y: center.y - (cx * sin + cy * cos),
        width: box.width,
        height: box.height,
        rotation: normalizeDegrees(rotationDeg),
    }
}

function handleMoves(handle: ResizeHandle): {
    left: boolean
    right: boolean
    top: boolean
    bottom: boolean
} {
    return {
        left: handle === 'top-left' || handle === 'bottom-left' || handle === 'left',
        right: handle === 'top-right' || handle === 'bottom-right' || handle === 'right',
        top: handle === 'top-left' || handle === 'top-right' || handle === 'top',
        bottom: handle === 'bottom-left' || handle === 'bottom-right' || handle === 'bottom',
    }
}

/**
 * Resize a rotated box by dragging a handle to a document point.
 * The pointer is projected on the box axes, so the opposite edge stays fixed
 * and resizing follows the box rotation (Figma behavior). With keepRatio a
 * corner drag follows the larger of the two axis ratios, preserving the
 * aspect ratio exactly.
 */
export function resizePlacedBox(
    start: PlacedBox,
    handle: ResizeHandle,
    pointer: { x: number; y: number },
    options: {
        keepRatio?: boolean
        minWidth?: number
        minHeight?: number
        maxWidth?: number
        maxHeight?: number
    } = {}
): PlacedBox {
    const minWidth = options.minWidth ?? 10
    const minHeight = options.minHeight ?? 10
    const maxWidth = options.maxWidth ?? Number.POSITIVE_INFINITY
    const maxHeight = options.maxHeight ?? Number.POSITIVE_INFINITY
    const moves = handleMoves(handle)
    const rad = toRadians(start.rotation)
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const dx = pointer.x - start.x
    const dy = pointer.y - start.y
    const localX = dx * cos + dy * sin
    const localY = -dx * sin + dy * cos

    let left = 0
    let right = start.width
    let top = 0
    let bottom = start.height
    if (moves.left) left = Math.max(localX, right - maxWidth)
    if (moves.right) right = Math.min(localX, left + maxWidth)
    if (moves.left) left = Math.min(left, right - minWidth)
    if (moves.right) right = Math.max(right, left + minWidth)
    if (moves.top) top = Math.max(localY, bottom - maxHeight)
    if (moves.bottom) bottom = Math.min(localY, top + maxHeight)
    if (moves.top) top = Math.min(top, bottom - minHeight)
    if (moves.bottom) bottom = Math.max(bottom, top + minHeight)

    if (options.keepRatio === true && moves.left !== moves.right && moves.top !== moves.bottom) {
        const widthRatio = (right - left) / start.width
        const heightRatio = (bottom - top) / start.height
        let scale = Math.max(
            widthRatio,
            heightRatio,
            minWidth / start.width,
            minHeight / start.height
        )
        scale = Math.min(scale, maxWidth / start.width, maxHeight / start.height)
        const width = start.width * scale
        const height = start.height * scale
        if (moves.left) left = right - width
        if (moves.top) top = bottom - height
        right = left + width
        bottom = top + height
    }

    return {
        x: start.x + left * cos - top * sin,
        y: start.y + left * sin + top * cos,
        width: right - left,
        height: bottom - top,
        rotation: start.rotation,
    }
}

function svgCursor(paths: string, angleDeg: number, fallback: string): string {
    const angle = Math.round(normalizeDegrees(angleDeg))
    const svg =
        `<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 24 24'>` +
        `<g transform='rotate(${angle} 12 12)' fill='none' stroke-linecap='round' stroke-linejoin='round'>` +
        `<g stroke='#ffffff' stroke-width='4.6'>${paths}</g>` +
        `<g stroke='#111827' stroke-width='2.6'>${paths}</g></g></svg>`
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 16 16, ${fallback}`
}

const ROTATE_CURSOR_PATHS = `<path d='M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8'/><path d='M21 3v5h-5'/>`
const RESIZE_CURSOR_PATHS = `<path d='M4 12h16'/><path d='M8 8l-4 4 4 4'/><path d='M16 8l4 4-4 4'/>`

/** Curved-arrow cursor for a rotation corner, turned to follow the drag direction. */
export function rotationCursor(corner: RotationCorner, layerRotationDeg: number): string {
    return svgCursor(
        ROTATE_CURSOR_PATHS,
        CORNER_OUTWARD_DEG[corner] + 90 + layerRotationDeg,
        'grab'
    )
}

function resizeCursorBaseDeg(handle: ResizeHandle): number {
    if (handle === 'top' || handle === 'bottom') return 90
    if (handle === 'left' || handle === 'right') return 0
    return CORNER_OUTWARD_DEG[handle]
}

/** Double-arrow cursor for a resize handle, aligned with the handle axis. */
export function resizeCursor(handle: ResizeHandle, layerRotationDeg: number): string {
    return svgCursor(RESIZE_CURSOR_PATHS, resizeCursorBaseDeg(handle) + layerRotationDeg, 'auto')
}

export interface Point {
    x: number
    y: number
}

export interface Bounds {
    x: number
    y: number
    width: number
    height: number
}

/** A page point in the box's own axes, from its top-left corner. */
export function toLocal(box: PlacedBox, point: Point): Point {
    const rad = toRadians(box.rotation)
    const dx = point.x - box.x
    const dy = point.y - box.y
    return {
        x: dx * Math.cos(rad) + dy * Math.sin(rad),
        y: -dx * Math.sin(rad) + dy * Math.cos(rad),
    }
}

export function fromLocal(box: PlacedBox, point: Point): Point {
    const rad = toRadians(box.rotation)
    return {
        x: box.x + point.x * Math.cos(rad) - point.y * Math.sin(rad),
        y: box.y + point.x * Math.sin(rad) + point.y * Math.cos(rad),
    }
}

/** The four corners, clockwise from the top left. */
export function boxCorners(box: PlacedBox): Point[] {
    return [
        fromLocal(box, { x: 0, y: 0 }),
        fromLocal(box, { x: box.width, y: 0 }),
        fromLocal(box, { x: box.width, y: box.height }),
        fromLocal(box, { x: 0, y: box.height }),
    ]
}

export function boundsOf(boxes: readonly PlacedBox[]): Bounds {
    const points = boxes.flatMap(boxCorners)
    const xs = points.map(point => point.x)
    const ys = points.map(point => point.y)
    const x = Math.min(...xs)
    const y = Math.min(...ys)
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

export function intersects(a: Bounds, b: Bounds): boolean {
    return (
        a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
    )
}

export function boxContains(box: PlacedBox, point: Point, slack = 0): boolean {
    const local = toLocal(box, point)
    return (
        local.x >= -slack &&
        local.y >= -slack &&
        local.x <= box.width + slack &&
        local.y <= box.height + slack
    )
}

export type HandleHit =
    | { mode: 'resize'; handle: ResizeHandle }
    | { mode: 'rotate'; handle: RotationCorner }

/**
 * What a pointer grabs on a selected box: a corner, an edge, or the ring outside
 * a corner that rotates. `reach` is the grab radius in page units; a small box
 * gives up part of it so that its middle still moves it.
 */
export function hitHandle(
    box: PlacedBox,
    point: Point,
    reach: number,
    edges: readonly ResizeHandle[]
): HandleHit | null {
    const local = toLocal(box, point)
    const inner = Math.min(reach, Math.max(reach / 4, Math.min(box.width, box.height) / 4))
    const inside = local.x > 0 && local.y > 0 && local.x < box.width && local.y < box.height
    const grab = inside ? inner : reach
    const corners: [RotationCorner, Point][] = [
        ['top-left', { x: 0, y: 0 }],
        ['top-right', { x: box.width, y: 0 }],
        ['bottom-right', { x: box.width, y: box.height }],
        ['bottom-left', { x: 0, y: box.height }],
    ]
    const nearest = corners
        .map(([handle, corner]) => ({
            handle,
            distance: Math.hypot(local.x - corner.x, local.y - corner.y),
        }))
        .toSorted((a, b) => a.distance - b.distance)[0]!
    if (nearest.distance <= grab) return { mode: 'resize', handle: nearest.handle }
    const alongX = local.x > 0 && local.x < box.width
    const alongY = local.y > 0 && local.y < box.height
    const edge: [ResizeHandle, boolean][] = [
        ['left', alongY && Math.abs(local.x) <= grab / 2],
        ['right', alongY && Math.abs(local.x - box.width) <= grab / 2],
        ['top', alongX && Math.abs(local.y) <= grab / 2],
        ['bottom', alongX && Math.abs(local.y - box.height) <= grab / 2],
    ]
    const hit = edge.find(([handle, near]) => near && edges.includes(handle))
    if (hit) return { mode: 'resize', handle: hit[0] }
    if (!inside && !alongX && !alongY && nearest.distance <= reach * 3)
        return { mode: 'rotate', handle: nearest.handle }
    return null
}

export interface Guides {
    vertical: number[]
    horizontal: number[]
}

export const NO_GUIDES: Guides = { vertical: [], horizontal: [] }

function nearestShift(points: number[], targets: number[], threshold: number) {
    let shift = 0
    let best = threshold
    let guide: number | null = null
    for (const target of targets) {
        for (const point of points) {
            const distance = Math.abs(target - point)
            if (distance < best || (distance === best && guide === null)) {
                best = distance
                shift = target - point
                guide = target
            }
        }
    }
    return { shift, guide }
}

const stops = (start: number, size: number) => [start, start + size / 2, start + size]

/** Pulls moving bounds onto the edges and centers of the page and other objects. */
export function snapBounds(
    moving: Bounds,
    others: readonly Bounds[],
    threshold: number
): { dx: number; dy: number; guides: Guides } {
    const x = nearestShift(
        stops(moving.x, moving.width),
        others.flatMap(item => stops(item.x, item.width)),
        threshold
    )
    const y = nearestShift(
        stops(moving.y, moving.height),
        others.flatMap(item => stops(item.y, item.height)),
        threshold
    )
    return {
        dx: x.shift,
        dy: y.shift,
        guides: {
            vertical: x.guide === null ? [] : [x.guide],
            horizontal: y.guide === null ? [] : [y.guide],
        },
    }
}
