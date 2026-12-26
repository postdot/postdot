import { useEffect } from 'react'

import { panelLine } from '../lent-tab'

/** Tells the worker that this panel is open, and when the person comes back to it. */
export function usePanelLine(windowId: number): void {
    useEffect(() => {
        let line: chrome.runtime.Port
        let closed = false
        const hold = () => {
            line = chrome.runtime.connect({ name: `${panelLine}${windowId}` })
            // The browser stops an idle worker now and then: this wakes it.
            line.onDisconnect.addListener(() => {
                if (!closed) setTimeout(hold, 250)
            })
        }
        hold()
        const used = () => {
            try {
                line.postMessage('used')
            } catch {
                // Between two lines: the next one says as much.
            }
        }
        addEventListener('focus', used)
        return () => {
            closed = true
            removeEventListener('focus', used)
            line.disconnect()
        }
    }, [windowId])
}
