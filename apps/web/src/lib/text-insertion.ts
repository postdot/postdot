/**
 * Inserts text at a selection inside a longer text, the way the composer's toolbar buttons
 * do: the selection is replaced, the caret lands after the inserted text, and a result that
 * would pass the field's maxLength is refused so the caller can keep the old value.
 */
export function insertTextAtSelection(
    value: string,
    inserted: string,
    selection: { readonly start: number; readonly end: number },
    maxLength?: number
): string | null {
    const start = Math.max(0, Math.min(selection.start, value.length))
    const end = Math.max(start, Math.min(selection.end, value.length))
    const next = value.slice(0, start) + inserted + value.slice(end)
    if (maxLength !== undefined && next.length > maxLength) return null
    return next
}
