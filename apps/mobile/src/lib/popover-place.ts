const MARGIN = 12
const WIDEST = 360

/**
 * Where a popover stands from the start of its button: centred on it, never past the margins of
 * the screen. `x` is counted from the left, as Android does in both directions.
 */
export function popoverPlace(
    button: { readonly x: number; readonly width: number },
    screen: number,
    rtl: boolean
): { readonly start: number; readonly width: number } {
    const width = Math.min(WIDEST, screen - 2 * MARGIN)
    const from = rtl ? screen - button.x - button.width : button.x
    const at = Math.min(
        Math.max(MARGIN, from + button.width / 2 - width / 2),
        screen - MARGIN - width
    )
    return { start: at - from, width }
}
