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

/**
 * Inserts a signature the way a person expects: on its own paragraph, never
 * glued to the preceding word. When the caret sits mid-line or at the end of a
 * non-empty line, a line break goes in first. When the text still ends with
 * the default signature prefill and the person picks a different signature,
 * the prefill is replaced instead of stacked, so the body never reads
 * "Avery, Field NotesAvery, Field Notes".
 */
export function insertSignatureAtSelection(
    value: string,
    signature: string,
    selection: { readonly start: number; readonly end: number },
    defaultSignature: string | undefined,
    maxLength?: number
): string | null {
    const start = Math.max(0, Math.min(selection.start, value.length))
    const end = Math.max(start, Math.min(selection.end, value.length))

    // Untouched prefill: the text is or ends with the default signature and the
    // caret is inside that trailing block. Picking another signature replaces
    // the prefill rather than appending a second copy.
    if (
        defaultSignature !== undefined &&
        defaultSignature !== signature &&
        defaultSignature.length > 0
    ) {
        if (value === defaultSignature) {
            return fitMaxLength(signature, maxLength)
        }
        if (value.endsWith(defaultSignature) && start >= value.length - defaultSignature.length) {
            const head = value.slice(0, value.length - defaultSignature.length)
            return fitMaxLength(head + signature, maxLength)
        }
    }

    // Paragraph rule: the signature starts on its own line. The caret already
    // sits at a line start when it is at position 0 or right after a newline;
    // anywhere else a line break goes in first.
    const atLineStart = start === 0 || value[start - 1] === '\n'
    const prefix = atLineStart ? '' : '\n'
    const next = value.slice(0, start) + prefix + signature + value.slice(end)
    return fitMaxLength(next, maxLength)
}

function fitMaxLength(value: string, maxLength: number | undefined): string | null {
    if (maxLength !== undefined && value.length > maxLength) return null
    return value
}
