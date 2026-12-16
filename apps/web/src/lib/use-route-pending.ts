import { useEffect, useState } from 'react'

/** How long a navigation may run before the pending signal appears. */
export const ROUTE_PENDING_DELAY_MS = 300

/** How long the signal stays once shown, so it never flashes. */
export const ROUTE_PENDING_MIN_MS = 300

export interface RoutePendingSignal {
    /** A navigation started. Shows the signal after the delay if it is still running. */
    start(): void
    /** The navigation committed. Hides the signal keeping the minimum display time. */
    stop(): void
    visible(): boolean
    subscribe(listener: () => void): () => void
    /** Clears timers and listeners. The signal can start again afterwards. */
    dispose(): void
}

export function createRoutePendingSignal(options?: {
    readonly delayMs?: number
    readonly minMs?: number
    readonly now?: () => number
    readonly setTimeout?: (run: () => void, delayMs: number) => unknown
    readonly clearTimeout?: (handle: unknown) => void
}): RoutePendingSignal {
    const delayMs = options?.delayMs ?? ROUTE_PENDING_DELAY_MS
    const minMs = options?.minMs ?? ROUTE_PENDING_MIN_MS
    const now = options?.now ?? Date.now
    const schedule = options?.setTimeout ?? ((run, ms) => globalThis.setTimeout(run, ms))
    const cancel = options?.clearTimeout ?? (handle => globalThis.clearTimeout(handle as never))

    const listeners = new Set<() => void>()
    let pending = false
    let shown = false
    let shownAt = 0
    let showTimer: unknown
    let hideTimer: unknown

    function notify() {
        for (const listener of listeners) listener()
    }

    function clearShowTimer() {
        if (showTimer !== undefined) cancel(showTimer)
        showTimer = undefined
    }

    function clearHideTimer() {
        if (hideTimer !== undefined) cancel(hideTimer)
        hideTimer = undefined
    }

    function hide() {
        hideTimer = undefined
        if (!shown) return
        shown = false
        notify()
    }

    return {
        start() {
            if (pending) return
            pending = true
            clearHideTimer()
            if (shown) return
            showTimer = schedule(() => {
                showTimer = undefined
                if (!pending || shown) return
                shown = true
                shownAt = now()
                notify()
            }, delayMs)
        },
        stop() {
            pending = false
            clearShowTimer()
            if (!shown || hideTimer !== undefined) return
            const remainingMs = minMs - (now() - shownAt)
            if (remainingMs <= 0) {
                hide()
            } else {
                hideTimer = schedule(hide, remainingMs)
            }
        },
        visible() {
            return shown
        },
        subscribe(listener) {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
        dispose() {
            pending = false
            shown = false
            clearShowTimer()
            clearHideTimer()
            listeners.clear()
        },
    }
}

/**
 * Tracks one router-wide navigation signal. Fast navigations never show it;
 * slow ones show it after the delay and keep it for the minimum display time.
 */
export function useRoutePendingSignal(isPending: boolean): boolean {
    const [signal] = useState(createRoutePendingSignal)
    const [visible, setVisible] = useState(false)

    useEffect(
        () =>
            signal.subscribe(() => {
                setVisible(signal.visible())
            }),
        [signal]
    )
    useEffect(() => {
        if (isPending) {
            signal.start()
        } else {
            signal.stop()
        }
    }, [isPending, signal])
    useEffect(
        () => () => {
            signal.dispose()
        },
        [signal]
    )

    return visible
}
