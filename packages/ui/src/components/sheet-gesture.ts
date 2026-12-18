/**
 * Pure dismiss math for the sheet drag. The component owns the Motion drag
 * session; the release decision here is a function of raw pointer travel and
 * velocity toward the dismiss edge, so it is unit-testable without a browser.
 * Offsets are in CSS pixels, velocities in pixels per second, both signed
 * positive toward the dismiss edge.
 */

/** Travel past this distance toward the edge commits the dismiss. */
export const SHEET_DISMISS_DISTANCE_PX = 100

/** A flick past the minimum distance at this speed commits the dismiss. */
export const SHEET_DISMISS_VELOCITY_PX_PER_S = 500

/** Below this travel a flick never dismisses, whatever its speed. */
export const SHEET_DISMISS_MIN_DISTANCE_PX = 24

export function resolveSheetDismiss(input: {
    readonly offset: number
    readonly velocity: number
}): boolean {
    const { offset, velocity } = input
    if (offset <= 0) return false
    if (offset >= SHEET_DISMISS_DISTANCE_PX) return true
    return offset >= SHEET_DISMISS_MIN_DISTANCE_PX && velocity >= SHEET_DISMISS_VELOCITY_PX_PER_S
}
