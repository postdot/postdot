export type ClipboardWriter = (text: string) => Promise<void>

function defaultClipboardWriter(): ClipboardWriter | null {
    if (typeof navigator === 'undefined' || typeof document === 'undefined') return null
    return navigator.clipboard?.writeText?.bind(navigator.clipboard) ?? copyBySelection
}

/**
 * The older way to copy, for a page served over plain HTTP, where browsers withhold the
 * clipboard: select the text in a field nobody sees and ask for a copy of the selection.
 */
async function copyBySelection(text: string): Promise<void> {
    const focused = document.activeElement
    const field = document.createElement('textarea')
    field.value = text
    field.readOnly = true
    field.style.cssText = 'position:fixed;inset:0 auto auto 0;opacity:0;pointer-events:none'
    // Inside the open dialog, if there is one: it would take the focus back from outside.
    ;(focused?.closest('[role="dialog"]') ?? document.body).append(field)
    try {
        field.select()
        if (!document.execCommand('copy')) throw new Error('The browser refused to copy')
    } finally {
        field.remove()
        if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
    }
}

/** For a caller that already tells a failure apart by the error it catches. */
export async function copyOrThrow(text: string): Promise<void> {
    if (!(await copyToClipboard(text))) throw new Error('The browser refused to copy')
}

/**
 * Copies text when the browser allows it. Returns false instead of throwing
 * when the clipboard is missing or refuses, so callers can show the honest
 * failure and keep the text on screen for manual copying.
 */
export async function copyToClipboard(
    text: string,
    writeText: ClipboardWriter | null = defaultClipboardWriter()
): Promise<boolean> {
    if (writeText === null) return false
    try {
        await writeText(text)
        return true
    } catch {
        return false
    }
}
