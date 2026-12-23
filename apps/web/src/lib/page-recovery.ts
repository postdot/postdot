import { useEffect } from 'react'

import { LazyChunkLoadError } from './lazy-pane'

const storageKey = 'postdot-page-recovery'
/** One automatic attempt per minute: a server that is really down is never asked in a loop. */
const pauseMs = 60_000
const delayMs = 1_000

/** A file of Studio that did not arrive. Its failure is remembered: only a new page asks again. */
export function isLostFile(error: unknown): boolean {
    if (error instanceof LazyChunkLoadError) return true
    return (
        error instanceof Error &&
        /dynamically imported module|importing a module script failed|unable to preload css/i.test(
            error.message
        )
    )
}

/**
 * The connection was cut while the page was opening: the network changed, a VPN started, the
 * laptop woke up. The files and answers under way are lost, and asking again is enough.
 */
export function isInterruptedLoad(error: unknown): boolean {
    if (isLostFile(error)) return true
    return (
        error instanceof TypeError &&
        /failed to fetch|networkerror|load failed|network connection was lost/i.test(error.message)
    )
}

/** Whether this page may start again by itself now; a yes is remembered. */
export function claimAutomaticReload(storage: Pick<Storage, 'getItem' | 'setItem'>, now: number) {
    try {
        const last = Number(storage.getItem(storageKey) ?? 0)
        if (now - last < pauseMs) return false
        storage.setItem(storageKey, String(now))
        return true
    } catch {
        // Without storage nothing would stop a loop.
        return false
    }
}

/** Opens the page again after an interrupted load: once by itself, then when the network is back. */
export function useInterruptedLoadRecovery(error: unknown, enabled: boolean) {
    const interrupted = enabled && isInterruptedLoad(error)
    useEffect(() => {
        if (!interrupted) return
        const reload = () => window.location.reload()
        window.addEventListener('online', reload)
        const timer =
            navigator.onLine && claimAutomaticReload(sessionStorage, Date.now())
                ? setTimeout(reload, delayMs)
                : undefined
        return () => {
            window.removeEventListener('online', reload)
            clearTimeout(timer)
        }
    }, [interrupted])
}
