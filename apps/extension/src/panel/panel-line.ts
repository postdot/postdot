import { useCallback, useEffect, useRef } from 'react'

import { panelLine, type PanelWord } from '../lent-tab'

/**
 * Tells the worker that this panel is open, and when the person comes back to it. Gives the way to
 * bring the Assistant to this browser.
 */
export function usePanelLine(windowId: number): () => void {
    const held = useRef<chrome.runtime.Port>(undefined)
    const tell = useCallback((word: PanelWord) => {
        try {
            held.current?.postMessage(word)
        } catch {
            // Between two lines: the next one says as much.
        }
    }, [])
    useEffect(() => {
        let line: chrome.runtime.Port
        let closed = false
        const hold = () => {
            line = held.current = chrome.runtime.connect({ name: `${panelLine}${windowId}` })
            // The browser stops an idle worker now and then: this wakes it.
            line.onDisconnect.addListener(() => {
                if (!closed) setTimeout(hold, 250)
            })
        }
        hold()
        // Once: a worker that wakes up is not a person who opens the panel.
        tell('opened')
        const used = () => tell('used')
        addEventListener('focus', used)
        return () => {
            closed = true
            removeEventListener('focus', used)
            line.disconnect()
        }
    }, [windowId, tell])
    return useCallback(() => tell('here'), [tell])
}
