const retryWindowMs = 30_000
const reloadKey = 'postdot:chunk-reload'

/** One automatic attempt per build and at most one per 30 seconds in the same tab. */
export function installChunkRecovery(build: string, confirmReload?: () => boolean) {
    let prompted = false
    window.addEventListener('vite:preloadError', () => {
        if (prompted) return

        const now = Date.now()
        try {
            const storage = window.sessionStorage
            const buildKey = `${reloadKey}:${build}`
            const last = Number(storage.getItem(reloadKey) ?? 0)
            if (storage.getItem(buildKey) !== null || now - last < retryWindowMs) return

            prompted = true
            if (confirmReload && !confirmReload()) return
            storage.setItem(buildKey, '1')
            storage.setItem(reloadKey, String(Date.now()))
            window.location.reload()
        } catch {
            // Let the route error surface when storage is unavailable.
        }
    })
}

export function afterPageLoad(run: () => void): () => void {
    let cancelIdle: (() => void) | undefined
    const schedule = () => {
        if (typeof window.requestIdleCallback === 'function') {
            const id = window.requestIdleCallback(run, { timeout: 3000 })
            cancelIdle = () => window.cancelIdleCallback(id)
        } else {
            const id = window.setTimeout(run, 1500)
            cancelIdle = () => window.clearTimeout(id)
        }
    }
    if (document.readyState === 'complete') schedule()
    else window.addEventListener('load', schedule, { once: true })
    return () => {
        window.removeEventListener('load', schedule)
        cancelIdle?.()
    }
}
