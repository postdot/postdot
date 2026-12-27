'use client'

import * as React from 'react'

/**
 * Reads, while a dialog or sheet panel first renders, what had the focus. A field with
 * `autoFocus` takes the focus as the panel is inserted, before the primitive looks at
 * where it came from: the primitive then remembers that field, which is gone when the
 * overlay closes, and focus falls back to the page.
 */
function RememberOpener({ opener }: { opener: React.RefObject<Element | null> }) {
    const [focused] = React.useState(() =>
        typeof document === 'undefined' ? null : document.activeElement
    )
    React.useLayoutEffect(() => {
        opener.current = focused
    }, [focused, opener])
    return null
}

/**
 * Decides where focus should land when a dialog or sheet closes.
 * - If something outside the panel already took focus while closing, leave it there (`false`).
 * - Otherwise return focus to the connected opener element recorded before `autoFocus` ran.
 * - If no connected opener was recorded, let the primitive use its default (`true`).
 */
function resolveOpenerFocus(panel: Element | null, opener: Element | null): HTMLElement | boolean {
    const active = document.activeElement
    if (active !== null && active !== document.body && !panel?.contains(active)) {
        return false
    }
    return opener instanceof HTMLElement && opener !== document.body && opener.isConnected
        ? opener
        : true
}

export { RememberOpener, resolveOpenerFocus }
