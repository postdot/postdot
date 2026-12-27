import { typedChange, type TypedChange } from '@postdot/core/typed-text'
import { Button } from '@postdot/ui/components/button'
import { KeyboardIcon } from '@solar-icons/react/linear/keyboard'
import { useRef } from 'react'

import * as m from '@/paraglide/messages.js'

/** Always there to erase: a touch keyboard says nothing when it erases an empty field. */
const KEPT = ' '

/**
 * Opens the keyboard of a touch screen for a page that lives on the server. A browser opens it only
 * for a field pressed by the person, so there is a button, and a field nobody sees behind it.
 */
export function BrowserPageKeyboard({
    onType,
    onEnter,
}: {
    readonly onType: (change: TypedChange) => void
    readonly onEnter: () => void
}) {
    const field = useRef<HTMLInputElement>(null)
    const written = useRef(KEPT)
    const start = () => {
        written.current = KEPT
        if (field.current) field.current.value = KEPT
    }
    return (
        <span className="relative hidden pointer-coarse:inline-flex">
            <input
                ref={field}
                aria-label={m.browser_keyboard_label()}
                tabIndex={-1}
                type="text"
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                // Under 16 px, iOS zooms the whole page in when the field takes the focus.
                className="pointer-events-none absolute inset-0 size-full text-base opacity-0"
                onChange={event => {
                    const text = event.target.value
                    const change = typedChange(written.current, text)
                    written.current = text
                    if (change.erase > 0 || change.write !== '') onType(change)
                    if (text === '') start()
                }}
                onKeyDown={event => {
                    event.stopPropagation()
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                    event.preventDefault()
                    onEnter()
                    start()
                }}
            />
            <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                    start()
                    field.current?.focus()
                }}>
                <KeyboardIcon aria-hidden="true" />
                {m.browser_keyboard_label()}
            </Button>
        </span>
    )
}
