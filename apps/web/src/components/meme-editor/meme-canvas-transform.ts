/**
 * Pure geometry for the meme canvas selection overlay.
 *
 * The overlay follows the Figma model: no antenna above the box. Resizing
 * happens from handles drawn inside the box, and rotation starts from a hit
 * zone placed just outside each corner, rotating around the box center.
 * Every screen-constant size is expressed in CSS pixels here and converted
 * to document units by the caller scale, so handles keep the same on-screen
 * size at every zoom level.
 */

export const SELECTION_SCREEN_PX = {
    borderWidth: 1.5,
    handleStrokeWidth: 1.25,
    resizeVisual: 8,
    resizeHit: 28,
    rotateHit: 28,
    rotateGap: 2,
} as const

export type RotationCorner = 'top-left' | 'top-right' | 'bottom-right' | 'bottom-left'

export type ResizeHandle = RotationCorner | 'top' | 'right' | 'bottom' | 'left'

export interface PlacedBox {
    x: number
    y: number
    width: number
    height: number
    rotation: number
}

export interface SelectionRect {
    x: number
    y: number
    width: number
    height: number
}

export interface ResizeOverlayHandle {
    handle: ResizeHandle
    visual: SelectionRect
    hit: SelectionRect
    cursor: string
}

export interface RotateOverlayZone {
    corner: RotationCorner
    hit: SelectionRect
    cursor: string
}

export interface SelectionOverlayGeometry {
    borderStrokeWidth: number
    handleStrokeWidth: number
    handleCornerRadius: number
    resize: ResizeOverlayHandle[]
    rotate: RotateOverlayZone[]
}

const CORNERS: RotationCorner[] = ['top-left', 'top-right', 'bottom-right', 'bottom-left']
const EDGE_HANDLES: ResizeHandle[] = ['top', 'right', 'bottom', 'left']

/** Outward diagonal angle of each corner, in screen degrees (clockwise from east). */
const CORNER_OUTWARD_DEG: Record<RotationCorner, number> = {
    'top-left': -135,
    'top-right': -45,
    'bottom-right': 45,
    'bottom-left': 135,
}

export function handlesForLayerKind(kind: 'text' | 'image' | 'shape'): ResizeHandle[] {
    return kind === 'image' ? [...CORNERS] : [...CORNERS, ...EDGE_HANDLES]
}

/** Normalize to (-180, 180], with -0 collapsed to 0. */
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

function visualRectForHandle(
    handle: ResizeHandle,
    width: number,
    height: number,
    size: number
): SelectionRect {
    switch (handle) {
        case 'top-left':
            return { x: 0, y: 0, width: size, height: size }
        case 'top-right':
            return { x: width - size, y: 0, width: size, height: size }
        case 'bottom-right':
            return { x: width - size, y: height - size, width: size, height: size }
        case 'bottom-left':
            return { x: 0, y: height - size, width: size, height: size }
        case 'top':
            return { x: width / 2 - size / 2, y: 0, width: size, height: size }
        case 'bottom':
            return { x: width / 2 - size / 2, y: height - size, width: size, height: size }
        case 'left':
            return { x: 0, y: height / 2 - size / 2, width: size, height: size }
        case 'right':
            return { x: width - size, y: height / 2 - size / 2, width: size, height: size }
    }
}

function rotateHitForCorner(
    corner: RotationCorner,
    width: number,
    height: number,
    hitSize: number,
    gap: number
): SelectionRect {
    const outside = gap + hitSize
    switch (corner) {
        case 'top-left':
            return { x: -outside, y: -outside, width: hitSize, height: hitSize }
        case 'top-right':
            return { x: width + gap, y: -outside, width: hitSize, height: hitSize }
        case 'bottom-right':
            return { x: width + gap, y: height + gap, width: hitSize, height: hitSize }
        case 'bottom-left':
            return { x: -outside, y: height + gap, width: hitSize, height: hitSize }
    }
}

/**
 * Overlay geometry in the box local frame (origin at the top-left corner,
 * before rotation). Resize visuals sit fully inside the box; resize hits are
 * centered on them, and rotation hits sit just outside the corners. Sizes
 * are document units derived from screen pixels through `scale`.
 */
export function selectionOverlayGeometry(
    box: PlacedBox,
    scale: number,
    layerKind: 'text' | 'image' | 'shape'
): SelectionOverlayGeometry {
    const safeScale = scale > 0 ? scale : 1
    const px = (screenPx: number): number => screenPx / safeScale
    const visualSize = Math.min(px(SELECTION_SCREEN_PX.resizeVisual), box.width, box.height)
    const resizeHitSize = px(SELECTION_SCREEN_PX.resizeHit)
    const rotateHitSize = px(SELECTION_SCREEN_PX.rotateHit)
    const rotateGap = px(SELECTION_SCREEN_PX.rotateGap)

    const resize = handlesForLayerKind(layerKind).map(handle => {
        const visual = visualRectForHandle(handle, box.width, box.height, visualSize)
        const hit: SelectionRect = {
            x: visual.x + visual.width / 2 - resizeHitSize / 2,
            y: visual.y + visual.height / 2 - resizeHitSize / 2,
            width: resizeHitSize,
            height: resizeHitSize,
        }
        return { handle, visual, hit, cursor: resizeCursor(handle, box.rotation) }
    })

    const rotate = CORNERS.map(corner => ({
        corner,
        hit: rotateHitForCorner(corner, box.width, box.height, rotateHitSize, rotateGap),
        cursor: rotationCursor(corner, box.rotation),
    }))

    return {
        borderStrokeWidth: px(SELECTION_SCREEN_PX.borderWidth),
        handleStrokeWidth: px(SELECTION_SCREEN_PX.handleStrokeWidth),
        handleCornerRadius: px(2),
        resize,
        rotate,
    }
}
