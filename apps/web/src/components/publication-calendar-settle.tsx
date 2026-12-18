import { MotionLazy, SPRINGS, animate, m, useMotionValue } from '@postdot/ui/motion'
import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

export interface CalendarSettleFlight {
    /** The rect the drag carry clone held at release. */
    readonly fromRect: DOMRect
    /** The rect the entry's chip occupies after the move committed. */
    readonly toRect: DOMRect
    /** The committed chip, cloned into the ghost so the flight is pixel-identical. */
    readonly content: HTMLElement
}

interface PublicationCalendarSettleProps {
    readonly flight: CalendarSettleFlight
    readonly onDone: () => void
}

/**
 * The M1 settle: after a drop commits, a clone of the entry flies from the
 * drop point into its new slot on the crisp spring, then hands off to the
 * real chip (which the calendar hid for the flight) in the same frame. The
 * drop reads as a placement, not a teleport. Loaded lazily by the calendar
 * so the Motion runtime stays out of the overview chunk.
 */
export function PublicationCalendarSettle({ flight, onDone }: PublicationCalendarSettleProps) {
    return (
        <MotionLazy>
            <SettleGhost flight={flight} onDone={onDone} />
        </MotionLazy>
    )
}

function SettleGhost({ flight, onDone }: PublicationCalendarSettleProps) {
    const x = useMotionValue(0)
    const y = useMotionValue(0)
    const width = useMotionValue(flight.fromRect.width)
    const height = useMotionValue(flight.fromRect.height)
    const hostRef = useRef<HTMLDivElement>(null)
    const doneRef = useRef(onDone)
    doneRef.current = onDone

    useLayoutEffect(() => {
        const host = hostRef.current
        if (host === null) return
        const clone = flight.content.cloneNode(true) as HTMLElement
        // The clone is inert decoration: no keys (selectors must not match
        // it), no focus, no pointer events.
        clone.removeAttribute('data-event-key')
        clone.removeAttribute('data-event-id')
        clone.removeAttribute('data-slot')
        clone.setAttribute('aria-hidden', 'true')
        clone.style.width = '100%'
        clone.style.height = '100%'
        clone.style.pointerEvents = 'none'
        host.appendChild(clone)
        return () => {
            clone.remove()
        }
    }, [flight])

    useLayoutEffect(() => {
        const config = SPRINGS.crisp
        // Every property flies on the same spring; completion waits for all
        // of them, because a zero-distance property (same-height chips)
        // finishes instantly and must not end the flight early.
        const controls = [
            animate(x, flight.toRect.left - flight.fromRect.left, config),
            animate(y, flight.toRect.top - flight.fromRect.top, config),
            animate(width, flight.toRect.width, config),
            animate(height, flight.toRect.height, config),
        ]
        let cancelled = false
        void Promise.all(controls.map(control => control.finished)).then(() => {
            if (!cancelled) doneRef.current()
        })
        return () => {
            cancelled = true
            for (const control of controls) control.stop()
        }
    }, [flight, height, width, x, y])

    return createPortal(
        <m.div
            ref={hostRef}
            aria-hidden="true"
            style={{
                position: 'fixed',
                left: flight.fromRect.left,
                top: flight.fromRect.top,
                width,
                height,
                x,
                y,
                zIndex: 100,
                pointerEvents: 'none',
            }}
        />,
        document.body
    )
}
