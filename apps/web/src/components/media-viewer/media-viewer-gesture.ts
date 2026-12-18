/**
 * Pure gesture math for the media viewer. The component owns pointer events
 * and DOM transforms; every decision here is a function of offsets,
 * velocities and stage size so the thresholds are unit-testable without a
 * browser. Velocities are in pixels per second, offsets in CSS pixels.
 */

/** Movement below this distance is still a tap, not a drag direction. */
export const GESTURE_AXIS_LOCK_SLOP_PX = 8

/** Full-width slide duration, matching the old spring's settle time. */
export const MEDIA_VIEWER_SLIDE_DURATION_MS = 280

export interface GestureSample {
    readonly x: number
    readonly y: number
    readonly t: number
}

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

/**
 * Velocity over the trailing window (default 120 ms), not the last segment
 * alone: a pointer that pauses before lifting keeps its real approach speed
 * instead of a near-zero or noise value.
 */
export function gestureVelocity(
    samples: readonly GestureSample[],
    axis: GestureAxis,
    windowMs: number = 120
): number {
    if (samples.length < 2) return 0
    const last = samples[samples.length - 1]!
    let first = samples[0]!
    for (const sample of samples) {
        if (sample.t >= last.t - windowMs) {
            first = sample
            break
        }
    }
    const elapsedMs = last.t - first.t
    if (elapsedMs <= 0) return 0
    const travel = axis === 'horizontal' ? last.x - first.x : last.y - first.y
    return (travel / elapsedMs) * 1000
}

/**
 * Diminishing resistance for drags past a gallery end (and upward drags):
 * small movement follows at about half strength, larger movement asymptotes
 * instead of running away. Sign is preserved and zero stays zero.
 */
export function rubberBandOffset(
    offset: number,
    dimension: number,
    resistance: number = 0.55
): number {
    if (offset === 0 || dimension <= 0) return 0
    const distance = Math.abs(offset)
    const resisted = (dimension * resistance * distance) / (dimension + resistance * distance)
    return offset < 0 ? -resisted : resisted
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
 * the caller rubber-bands those drags and springs them back.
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

/** Scale while dragging down to dismiss: the image recedes slightly. */
export function verticalDismissScale(offsetY: number, stageHeight: number): number {
    if (offsetY <= 0 || stageHeight <= 0) return 1
    return 1 - 0.06 * clampProgress(offsetY / stageHeight)
}

/** Scale of the peeking neighbour as it arrives: from 0.96 to full size. */
export function peekScale(travelPx: number, stageWidth: number): number {
    if (stageWidth <= 0) return 1
    return 0.96 + 0.04 * clampProgress(Math.abs(travelPx) / stageWidth)
}

/** Time left to finish a slide from a partially dragged position. */
export function remainingSlideDurationMs(
    progress: number,
    fullMs: number = MEDIA_VIEWER_SLIDE_DURATION_MS
): number {
    const remaining = Math.round((1 - clampProgress(progress)) * fullMs)
    return Math.min(fullMs, Math.max(120, remaining))
}

/** Time to spring a short drag back: at least the fast token, never a crawl. */
export function settleDurationMs(
    progress: number,
    fullMs: number = MEDIA_VIEWER_SLIDE_DURATION_MS
): number {
    const settled = Math.round(120 + clampProgress(progress) * (fullMs - 120))
    return Math.min(fullMs, Math.max(120, settled))
}
