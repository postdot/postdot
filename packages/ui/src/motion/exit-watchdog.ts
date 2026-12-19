import { useEffect, useState } from 'react'

const warned = new Set<string>()

/**
 * Safety net for AnimatePresence exits on the ADR-116 motion surfaces.
 *
 * Motion 12.x can leave an exiting element mounted forever when its exit
 * never completes: an element born already exiting (upstream #4049, fixed
 * only in 15.x, and there is no later 12.x), an exit animation whose promise
 * never settles, or MeasureLayout waiting on a projection animation that
 * never finishes. Presence alone cannot detect any of these, so the surface
 * arms a timer the moment its exit starts. If the element is still mounted
 * when the timer fires, the exit stalled: the surface renders nothing, which
 * unmounts the motion consumers, unregisters them from the presence child and
 * lets AnimatePresence evict the key. The timeout is the exit duration plus a
 * margin, so a healthy exit always finishes first.
 *
 * The stall is logged outside production, once per label, so the net can
 * never hide a real bug: every forced removal is visible in dev and CI
 * traces.
 *
 * @returns true once the watchdog fired; the surface should render nothing.
 */
export function useExitWatchdog(isPresent: boolean, timeoutMs: number, label: string): boolean {
    const [stalled, setStalled] = useState(false)
    useEffect(() => {
        if (isPresent) {
            setStalled(false)
            return
        }
        const timer = setTimeout(() => {
            setStalled(true)
            if (process.env.NODE_ENV !== 'production' && !warned.has(label)) {
                warned.add(label)
                console.warn(
                    `[motion] exit stalled for ${label}: still mounted ${Math.round(timeoutMs)}ms after the exit started, rendering nothing so AnimatePresence can evict it`
                )
            }
        }, timeoutMs)
        return () => clearTimeout(timer)
    }, [isPresent, timeoutMs, label])
    return stalled
}
