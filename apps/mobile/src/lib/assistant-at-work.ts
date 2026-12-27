import { useSyncExternalStore } from 'react'

/**
 * Whether the conversation that is open uses the browser right now. The conversation stays under
 * the browser's screen and keeps reading: it tells, so that nothing is read twice.
 */
let busy = false
const listeners = new Set<() => void>()

export function tellBrowserBusy(next: boolean): void {
    if (busy === next) return
    busy = next
    for (const listener of listeners) listener()
}

export const useBrowserBusy = () =>
    useSyncExternalStore(
        listener => {
            listeners.add(listener)
            return () => void listeners.delete(listener)
        },
        () => busy
    )
