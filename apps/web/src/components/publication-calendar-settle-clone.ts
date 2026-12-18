/**
 * Prepares the flight clone for the calendar settle ghost. The committed chip
 * is hidden with an inline opacity while the flight runs, and cloneNode copies
 * inline styles, so the clone must drop that override or the ghost flies
 * invisibly for the whole flight. The clone is inert decoration: no keys
 * (selectors must not match it), no focus, no pointer events.
 */
export function prepareSettleClone(source: HTMLElement): HTMLElement {
    const clone = source.cloneNode(true) as HTMLElement
    clone.removeAttribute('data-event-key')
    clone.removeAttribute('data-event-id')
    clone.removeAttribute('data-slot')
    clone.setAttribute('aria-hidden', 'true')
    // The source chip carries an inline opacity 0 while the flight runs (the
    // real chip stays hidden and is revealed when the ghost lands); the clone
    // must not inherit it.
    clone.style.removeProperty('opacity')
    clone.style.width = '100%'
    clone.style.height = '100%'
    clone.style.pointerEvents = 'none'
    return clone
}
