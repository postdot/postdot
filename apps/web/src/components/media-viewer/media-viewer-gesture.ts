/**
 * Pure gesture math for the media viewer. The component owns the Motion drag
 * session; every release decision here is a function of offsets, velocities
 * and stage size so the thresholds are unit-testable without a browser.
 * Velocities are in pixels per second, offsets in CSS pixels.
 */

/** Movement below this distance is still a tap, not a drag direction. */
export const GESTURE_AXIS_LOCK_SLOP_PX = 8

/** Full-width slide duration, matching the old spring's settle time. */
export const MEDIA_VIEWER_SLIDE_DURATION_MS = 280

export type GestureAxis = 'horizontal' | 'vertical'

export type HorizontalSwipeDirection = 'next' | 'previous'

/** The axis with the larger travel once travel passes the slop, else none. */
export function lockGestureAxis(
    offsetX: number,
    offsetY: number,
    slopPx: number = GESTURE_AXIS_LOCK_SLOP_PX
): GestureAxis | null {
    if (Math.max(Math.abs(offsetX), Math.abs(offsetY)) < slopPx) return null
    return Math.abs(offsetX) >= Math.abs(offsetY) ? 'horizontal' : 'vertical'
}

export function clampProgress(value: number): number {
    if (value <= 0) return 0
    if (value >= 1) return 1
    return value
}

/**
 * A horizontal swipe navigates when the drag travelled far enough, when it
 * flicked fast enough past a minimum distance, or under the confidence
 * weighting the motion version used (|offset| x |velocity| >= 10_000).
 * Velocity must agree in sign with the offset. Gallery ends never navigate:
 * the drag constraints rubber-band those and the release springs back.
 */
export function resolveHorizontalSwipe(input: {
    readonly offsetX: number
    readonly velocityX: number
    readonly stageWidth: number
    readonly hasNext: boolean
    readonly hasPrevious: boolean
}): HorizontalSwipeDirection | null {
    const { offsetX, velocityX, stageWidth, hasNext, hasPrevious } = input
    if (offsetX === 0) return null
    const direction: HorizontalSwipeDirection = offsetX < 0 ? 'next' : 'previous'
    if (direction === 'next' && !hasNext) return null
    if (direction === 'previous' && !hasPrevious) return null
    // A held-still release has no velocity; distance alone decides then. A
    // release velocity against the travel means the pointer threw back.
    if (velocityX !== 0 && Math.sign(velocityX) !== Math.sign(offsetX)) return null

    const distance = Math.abs(offsetX)
    const velocity = Math.abs(velocityX)
    const distanceThreshold = Math.max(56, stageWidth * 0.22)
    if (distance >= distanceThreshold) return direction
    if (distance >= 48 && velocity >= 500) return direction
    if (distance >= 24 && distance * velocity >= 10_000) return direction
    return null
}

/** Dragging down dismisses once travel or downward velocity passes. */
export function resolveVerticalDismiss(input: {
    readonly offsetY: number
    readonly velocityY: number
    readonly stageHeight: number
}): boolean {
    const { offsetY, velocityY, stageHeight } = input
    if (offsetY <= 0) return false
    const distanceThreshold = Math.max(84, stageHeight * 0.18)
    if (offsetY >= distanceThreshold) return true
    if (offsetY >= 56 && velocityY >= 650) return true
    return false
}

/** Time left to finish a slide from a partially dragged position. */
export function remainingSlideDurationMs(
    progress: number,
    fullMs: number = MEDIA_VIEWER_SLIDE_DURATION_MS
): number {
    const remaining = Math.round((1 - clampProgress(progress)) * fullMs)
    return Math.min(fullMs, Math.max(120, remaining))
}

/**
 * A thumbnail click travels to the asset the user selected, not to the
 * neighbour in the click direction: with three or more assets a non-adjacent
 * thumbnail is several slots away, and a direction-only travel would open the
 * adjacent asset instead. Returns the selected index and the travel direction,
 * or null when the selection is unknown or already current.
 */
export function thumbnailTravelTarget(
    assetIds: readonly string[],
    currentIndex: number,
    selectedId: string
): { index: number; direction: 1 | -1 } | null {
    const index = assetIds.indexOf(selectedId)
    if (index < 0 || index === currentIndex) return null
    return { index, direction: index > currentIndex ? 1 : -1 }
}
