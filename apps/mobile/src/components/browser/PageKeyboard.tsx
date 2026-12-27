import type { BrowserTypingField } from '@postdot/core/assistant-browser'
import { typedChange } from '@postdot/core/typed-text'
import { useEffect, useImperativeHandle, useRef, type ComponentRef, type Ref } from 'react'
import { TextInput, type KeyboardTypeOptions } from 'react-native'
import { KeyboardEvents } from 'react-native-keyboard-controller'

import type { BrowserView } from '../../lib/assistant-browser'

const KEYS: Partial<Record<BrowserTypingField, KeyboardTypeOptions>> = {
    email: 'email-address',
    url: 'url',
    tel: 'phone-pad',
    number: 'decimal-pad',
}

/** The page moves its focus a moment after the finger: until then, nobody knows what it wants. */
const PAGE_FOCUS_MS = 380

export interface PageKeyboardHandle {
    readonly toggle: () => void
    readonly close: () => void
    /** A finger pressed the page. */
    readonly pressed: () => void
}

/**
 * The phone's own keyboard, for a page that lives on the server. It opens when a field of the page
 * takes the focus, and what it writes goes there; nothing is shown or kept here.
 */
export function PageKeyboard({
    view,
    field,
    label,
    ref,
}: {
    readonly view: BrowserView
    /** What the focused field takes, null without one, undefined when the server cannot tell. */
    readonly field: BrowserTypingField | null | undefined
    readonly label: string
    readonly ref: Ref<PageKeyboardHandle>
}) {
    const input = useRef<ComponentRef<typeof TextInput>>(null)
    const written = useRef('')
    const open = useRef(false)
    const wanted = useRef(field)
    wanted.current = field
    const later = useRef<ReturnType<typeof setTimeout>>(undefined)

    const begin = () => {
        written.current = ''
        input.current?.clear()
        input.current?.focus()
    }

    useEffect(() => {
        const shown = KeyboardEvents.addListener('keyboardDidShow', () => {
            open.current = true
        })
        const hidden = KeyboardEvents.addListener('keyboardDidHide', () => {
            open.current = false
            // A field that keeps the focus would not open the keyboard a second time.
            input.current?.blur()
        })
        return () => {
            shown.remove()
            hidden.remove()
            clearTimeout(later.current)
        }
    }, [])

    useEffect(() => {
        if (field === undefined) return
        if (field === null) input.current?.blur()
        else begin()
    }, [field])

    useImperativeHandle(ref, () => ({
        toggle: () => (open.current ? input.current?.blur() : begin()),
        close: () => input.current?.blur(),
        pressed: () => {
            written.current = ''
            input.current?.clear()
            clearTimeout(later.current)
            later.current = setTimeout(() => {
                if (wanted.current != null && !open.current) begin()
            }, PAGE_FOCUS_MS)
        },
    }))

    return (
        <TextInput
            ref={input}
            accessibilityLabel={label}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            importantForAutofill="no"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            spellCheck={false}
            caretHidden
            keyboardType={(field && KEYS[field]) || 'default'}
            secureTextEntry={field === 'password'}
            returnKeyType={field === 'search' ? 'search' : field === 'multiline' ? 'default' : 'go'}
            submitBehavior="submit"
            onChangeText={text => {
                const change = typedChange(written.current, text)
                written.current = text
                if (change.erase > 0 || change.write !== '') view.type(change)
            }}
            onKeyPress={({ nativeEvent }) => {
                // Nothing left here to erase, but the page may still hold words.
                if (nativeEvent.key === 'Backspace' && written.current === '')
                    view.press('Backspace')
            }}
            onSubmitEditing={() => {
                view.press('Enter')
                written.current = ''
                input.current?.clear()
            }}
            style={{ position: 'absolute', bottom: 0, width: 1, height: 1, opacity: 0 }}
        />
    )
}
