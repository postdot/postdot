/**
 * Pure sheet motion decisions, kept free of react-native so the drag
 * thresholds stay unit-testable. A finger-driven sheet uses a spring
 * (Reanimated designer parameters), never a timing curve, so velocity
 * carries through an interruption.
 */

export interface SheetSpringConfig {
    readonly duration: number
    readonly dampingRatio: number
    readonly overshootClamping: boolean
}

/** Sheet enter and settle: about 300 ms perceived, slight overshoot. */
export const sheetSpring: SheetSpringConfig = {
    duration: 300,
    dampingRatio: 0.8,
    overshootClamping: true,
}

/** Press feedback spring for buttons: short, no overshoot. */
export const pressSpring: SheetSpringConfig = {
    duration: 200,
    dampingRatio: 1,
    overshootClamping: true,
}

/** Dismiss when dragged past this distance, whatever the velocity. */
export const sheetDismissDistance = 120

/** A flick dismisses at this velocity even from a short drag. */
export const sheetDismissVelocity = 600

export function shouldDismissSheet(offsetY: number, velocityY: number): boolean {
    'worklet'
    if (offsetY > sheetDismissDistance) return true
    return offsetY > 0 && velocityY > sheetDismissVelocity
}

/** Upward drags resist instead of hitting a hard stop. */
export function sheetDragOffset(offsetY: number): number {
    'worklet'
    return offsetY < 0 ? offsetY * 0.35 : offsetY
}

/**
 * Where the sheet's open spring starts, as a translateY offset from its
 * rest position (positive starts lower, negative starts higher). Without
 * an origin the sheet starts fully below the screen; with one its top
 * edge starts at the summoning card's top edge, clamped to the screen,
 * so the sheet opens from the card that summoned it (M11).
 */
export function sheetOpenOffset(
    originY: number | null | undefined,
    restTop: number,
    windowHeight: number,
    sheetHeight: number
): number {
    if (originY === null || originY === undefined) return sheetHeight + 48
    return Math.min(Math.max(originY, 0), windowHeight) - restTop
}
