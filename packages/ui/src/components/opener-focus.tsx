'use client'

import * as React from 'react'

interface OpenerFallback {
    readonly nextItem: Element | null
    readonly prevItem: Element | null
}

const LIST_ITEM_SELECTOR = 'li, tr, [role="listitem"], [role="row"]'
const MENU_TRIGGER_SELECTOR =
    '[data-slot="dropdown-menu-trigger"][data-popup-open], [aria-expanded="true"][aria-haspopup="menu"]'
const FOCUSABLE_SELECTOR =
    'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

const openerFallbacks = new WeakMap<Element, OpenerFallback>()

function captureOpener(): Element | null {
    if (typeof document === 'undefined') return null
    const active = document.activeElement
    if (active === null) return null
    // When a dialog or sheet opens from a dropdown menu item, that menu item unmounts
    // as the menu closes; prefer its surviving trigger so closing returns focus there.
    const effective =
        active.closest('[role="menu"]') !== null
            ? (document.querySelector(MENU_TRIGGER_SELECTOR) ?? active)
            : active
    const item = effective.closest(LIST_ITEM_SELECTOR)
    if (item !== null) {
        openerFallbacks.set(effective, {
            nextItem: item.nextElementSibling,
            prevItem: item.previousElementSibling,
        })
    }
    return effective
}

function firstFocusableIn(element: Element | null): HTMLElement | null {
    if (element === null || !element.isConnected) return null
    if (element instanceof HTMLElement && element.matches(FOCUSABLE_SELECTOR)) return element
    const nested = element.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)
    return nested !== null && nested.isConnected ? nested : null
}

/**
 * Reads, while a dialog or sheet panel first renders, what had the focus. A field with
 * `autoFocus` takes the focus as the panel is inserted, before the primitive looks at
 * where it came from: the primitive then remembers that field, which is gone when the
 * overlay closes, and focus falls back to the page.
 */
function RememberOpener({ opener }: { opener: React.RefObject<Element | null> }) {
    const [focused] = React.useState(captureOpener)
    React.useLayoutEffect(() => {
        opener.current = focused
    }, [focused, opener])
    return null
}

/**
 * Decides where focus should land when a dialog or sheet closes.
 * - If something outside the panel already took focus while closing, leave it there (`false`).
 * - Otherwise return focus to the connected opener element recorded before `autoFocus` ran.
 * - If the opener was removed (for example after deleting a list item), move focus to the
 *   next or previous surviving sibling item in the same list.
 * - If no connected target was recorded, let the primitive use its default (`true`).
 */
function resolveOpenerFocus(panel: Element | null, opener: Element | null): HTMLElement | boolean {
    const active = document.activeElement
    if (active !== null && active !== document.body && !panel?.contains(active)) {
        return false
    }
    if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) {
        return opener
    }
    if (opener !== null) {
        const fallback = openerFallbacks.get(opener)
        if (fallback !== undefined) {
            const target =
                firstFocusableIn(fallback.nextItem) ?? firstFocusableIn(fallback.prevItem)
            if (target !== null) return target
        }
    }
    return true
}

export { RememberOpener, resolveOpenerFocus }
