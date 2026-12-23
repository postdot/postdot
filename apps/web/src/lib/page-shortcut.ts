/** Whether a key pressed there writes text. */
export function isEditableTarget(target: EventTarget | null): boolean {
    return (
        target !== null &&
        target instanceof HTMLElement &&
        (target.isContentEditable ||
            target instanceof HTMLInputElement ||
            target instanceof HTMLTextAreaElement ||
            target instanceof HTMLSelectElement)
    )
}

/** Two keys closer than this belong to the same word. */
const TYPING_GAP = 1_000

/**
 * Decides whether a plain letter is a shortcut of the page. A letter in the middle of typing is
 * text, even when the field it was meant for just became read-only: an editor frozen by an
 * access check must not turn the rest of the word into commands. Show it every key.
 */
export function createPageShortcutGuard() {
    let previousKeyAt = Number.NEGATIVE_INFINITY
    return (event: KeyboardEvent, letter: string): boolean => {
        const typing = event.timeStamp - previousKeyAt < TYPING_GAP
        previousKeyAt = event.timeStamp
        return (
            !typing &&
            !event.isComposing &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey &&
            !event.shiftKey &&
            event.key.toLowerCase() === letter &&
            !isEditableTarget(event.target)
        )
    }
}
