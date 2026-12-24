import { useEffect, useRef, type RefObject } from 'react'

const POPUP =
    '[data-slot="popover-content"][data-open], [data-slot="dropdown-menu-content"][data-open], [data-slot="context-menu-content"][data-open], [data-slot="select-content"][data-open]'

const LAYERS_MARK = 'postdot:layers'

/** Something is being typed there. A slider is an input too, but takes no text. */
const inField = (target: EventTarget | null) =>
    target instanceof Element &&
    target.closest('input:not([type="range"]), textarea, [contenteditable]') !== null

/** The conversation beside the page has keys and a clipboard of its own. */
const inAssistant = (target: EventTarget | null) =>
    target instanceof Element && target.closest('[data-editor-assistant]') !== null

export interface EditorKeys {
    readonly enabled: boolean
    readonly escape: () => void
    /** True when the key meant something. */
    readonly shortcut: (event: KeyboardEvent) => boolean
    readonly styleText?: (key: string) => boolean
    readonly setPanning?: (panning: boolean) => void
    readonly copy?: (cutting: boolean) => boolean
    readonly paste?: () => void
    /** Layers were copied and the system's clipboard does not say so, as from a menu. */
    readonly unmarked?: RefObject<boolean>
    readonly addFiles?: (files: File[]) => void
}

/**
 * The keyboard and the clipboard of the editor. Keys are taken before anything else sees
 * them, because Studio has single-key shortcuts of its own behind the editor.
 */
export function useEditorKeys(keys: EditorKeys) {
    const live = useRef(keys)
    live.current = keys

    useEffect(() => {
        // Copying does not wait for the browser's own event: some send none when no text is
        // selected. That event, when it comes, only leaves the mark.
        let copied = false
        let pasting: ReturnType<typeof setTimeout> | undefined
        const clipboardKey = (event: KeyboardEvent, now: EditorKeys) => {
            const key = event.key.toLowerCase()
            if (event.shiftKey || event.altKey) return
            if (key === 'c' || key === 'x') {
                if (!now.copy?.(key === 'x')) return
                copied = true
            } else if (key === 'v') {
                clearTimeout(pasting)
                pasting = setTimeout(() => live.current.paste?.(), 120)
            }
        }
        const onKeyDown = (event: KeyboardEvent) => {
            const now = live.current
            if (inAssistant(event.target)) {
                // Neither the editor nor the page behind it takes a letter pressed there.
                const plain = !event.ctrlKey && !event.metaKey && !event.altKey
                if (plain && /^\S$/u.test(event.key) && !inField(event.target))
                    event.stopPropagation()
                return
            }
            if (!now.enabled || event.defaultPrevented || document.querySelector(POPUP)) return
            const take = () => {
                event.preventDefault()
                event.stopPropagation()
            }
            if (event.key === 'Escape') {
                // A field first drops what was typed in it.
                if (event.target instanceof HTMLInputElement && inField(event.target)) return
                take()
                now.escape()
                return
            }
            if (event.ctrlKey || event.metaKey) {
                if (now.styleText?.(event.key.toLowerCase())) return take()
            }
            if (inField(event.target)) return
            if ((event.ctrlKey || event.metaKey) && !event.repeat) clipboardKey(event, now)
            const control =
                event.target instanceof Element &&
                event.target.closest('button, [role="slider"], input[type="range"]') !== null
            if (event.key === ' ' && now.setPanning) {
                if (control) return
                take()
                now.setPanning(true)
                return
            }
            // Enter and arrows belong to the control that has the focus.
            if (control && /^(?:Enter|Arrow)/u.test(event.key)) return
            if (now.shortcut(event)) take()
        }
        const onKeyUp = (event: KeyboardEvent) => {
            if (event.key === ' ') live.current.setPanning?.(false)
        }
        const onCopy = (event: ClipboardEvent) => {
            const now = live.current
            if (!now.enabled || inField(event.target) || inAssistant(event.target)) return
            // From the browser's own menu there was no key.
            if (!copied && !now.copy?.(event.type === 'cut')) return
            copied = false
            if (now.unmarked) now.unmarked.current = false
            event.preventDefault()
            // Leaves a mark so that a later paste can tell our copy from a newer one.
            event.clipboardData?.setData('text/plain', LAYERS_MARK)
        }
        const onPaste = (event: ClipboardEvent) => {
            clearTimeout(pasting)
            const now = live.current
            if (!now.enabled || inField(event.target) || inAssistant(event.target)) return
            const files = [...(event.clipboardData?.files ?? [])]
            const text = event.clipboardData?.getData('text/plain')
            if (files.some(file => file.type.startsWith('image/'))) now.addFiles?.(files)
            // Drawing programs copy a drawing as its source.
            else if (text && /^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/u.test(text))
                now.addFiles?.([new File([text], 'drawing.svg', { type: 'image/svg+xml' })])
            else if (text === LAYERS_MARK || now.unmarked?.current) now.paste?.()
            else return
            event.preventDefault()
        }
        window.addEventListener('keydown', onKeyDown, { capture: true })
        window.addEventListener('keyup', onKeyUp)
        window.addEventListener('copy', onCopy)
        window.addEventListener('cut', onCopy)
        window.addEventListener('paste', onPaste)
        return () => {
            clearTimeout(pasting)
            window.removeEventListener('keydown', onKeyDown, { capture: true })
            window.removeEventListener('keyup', onKeyUp)
            window.removeEventListener('copy', onCopy)
            window.removeEventListener('cut', onCopy)
            window.removeEventListener('paste', onPaste)
        }
    }, [])
}
