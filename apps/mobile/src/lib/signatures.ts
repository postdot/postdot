/**
 * Inserting a project signature into the composer text, the way the Studio
 * does: on its own paragraph, never glued to the preceding word, and an
 * untouched default-signature prefill is replaced instead of stacked.
 */
export function insertSignatureAtSelection(
    value: string,
    signature: string,
    selection: { readonly start: number; readonly end: number },
    defaultSignature: string | undefined,
    maxLength?: number
): { readonly text: string; readonly caret: number } | null {
    const start = Math.max(0, Math.min(selection.start, value.length))
    const end = Math.max(start, Math.min(selection.end, value.length))

    if (
        defaultSignature !== undefined &&
        defaultSignature !== signature &&
        defaultSignature.length > 0
    ) {
        if (value === defaultSignature) {
            return fit(signature, signature.length, maxLength)
        }
        if (value.endsWith(defaultSignature) && start >= value.length - defaultSignature.length) {
            const head = value.slice(0, value.length - defaultSignature.length)
            return fit(head + signature, head.length + signature.length, maxLength)
        }
    }

    const atLineStart = start === 0 || value[start - 1] === '\n'
    const prefix = atLineStart ? '' : '\n'
    const next = value.slice(0, start) + prefix + signature + value.slice(end)
    return fit(next, start + prefix.length + signature.length, maxLength)
}

function fit(
    text: string,
    caret: number,
    maxLength: number | undefined
): { readonly text: string; readonly caret: number } | null {
    if (maxLength !== undefined && text.length > maxLength) return null
    return { text, caret }
}
