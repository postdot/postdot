import { Dialog as SheetPrimitive } from '@base-ui/react/dialog'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { animate, useMotionValue, useMotionValueEvent } from 'motion/react'
import * as React from 'react'

import { cn } from '../lib/utils'
import { SPRINGS, useMotionPrefs } from '../motion/springs'
import { Button } from './button'
import { resolveSheetDismiss } from './sheet-gesture'

interface SheetPresence {
    /** The panel registers its exit runner; null when no panel is mounted. */
    registerExit: (run: ((done: () => void) => void) | null) => void
    /** Close through the panel exit (drag-to-dismiss). */
    requestClose: () => void
    /** Invalidated when the sheet reopens mid-exit, so a stale exit cannot finish the close. */
    generationRef: React.RefObject<number>
}

const SheetPresenceContext = React.createContext<SheetPresence | null>(null)

function Sheet({
    open,
    onOpenChange,
    actionsRef: actionsRefProp,
    ...props
}: SheetPrimitive.Root.Props) {
    const actionsRef = React.useRef<SheetPrimitive.Root.Actions | null>(null)
    const exitRef = React.useRef<((done: () => void) => void) | null>(null)
    const generationRef = React.useRef(0)
    const onOpenChangeRef = React.useRef(onOpenChange)
    onOpenChangeRef.current = onOpenChange

    // Forward the imperative actions to a consumer that passed its own ref.
    React.useEffect(() => {
        if (actionsRefProp) actionsRefProp.current = actionsRef.current
    })

    const handleOpenChange = React.useCallback(
        (nextOpen: boolean, eventDetails: SheetPrimitive.Root.ChangeEventDetails) => {
            if (nextOpen) {
                // A reopen invalidates any exit still running.
                generationRef.current += 1
            } else if (exitRef.current !== null) {
                // Keep the popup mounted while the panel runs its exit motion;
                // the runner calls unmount() when the motion finishes.
                eventDetails.preventUnmountOnClose()
                const generation = generationRef.current
                exitRef.current(() => {
                    if (generation === generationRef.current) actionsRef.current?.unmount()
                })
            }
            onOpenChangeRef.current?.(nextOpen, eventDetails)
        },
        []
    )

    const presence = React.useMemo<SheetPresence>(
        () => ({
            registerExit: run => {
                exitRef.current = run
            },
            requestClose: () => actionsRef.current?.close(),
            generationRef,
        }),
        []
    )

    return (
        <SheetPresenceContext.Provider value={presence}>
            <SheetPrimitive.Root
                data-slot="sheet"
                open={open}
                onOpenChange={handleOpenChange}
                actionsRef={actionsRef}
                {...props}
            />
        </SheetPresenceContext.Provider>
    )
}

function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
    return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
    return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

function SheetPortal({ ...props }: SheetPrimitive.Portal.Props) {
    return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

// Ending sheets drop pointer events at once, but only while they stay
// closed: navigation has already committed underneath, so a tap during
// the fade-out must reach the new page instead of the fading backdrop,
// and a sheet reopened mid-fade must be interactive again at once.
function SheetOverlay({ className, ...props }: SheetPrimitive.Backdrop.Props) {
    return (
        <SheetPrimitive.Backdrop
            data-slot="sheet-overlay"
            className={cn(
                'fixed inset-0 z-50 bg-black/30 transition-opacity duration-(--duration-fast) ease-(--ease-out-quart) data-ending-style:data-closed:pointer-events-none data-ending-style:opacity-0 data-starting-style:opacity-0 dark:bg-black/55',
                className
            )}
            {...props}
        />
    )
}

type SheetSide = 'top' | 'right' | 'bottom' | 'left'

function sideAxis(side: SheetSide): { vertical: boolean; dismissSign: 1 | -1 } {
    switch (side) {
        case 'right':
            return { vertical: false, dismissSign: 1 }
        case 'left':
            return { vertical: false, dismissSign: -1 }
        case 'bottom':
            return { vertical: true, dismissSign: 1 }
        case 'top':
            return { vertical: true, dismissSign: -1 }
    }
}

/** Follow rate while dragging: free-ish toward the dismiss edge, firm inward. */
const DRAG_FOLLOW_TOWARD_DISMISS = 0.6
const DRAG_FOLLOW_INWARD = 0.08

interface SheetDrag {
    readonly pointerId: number
    readonly startX: number
    readonly startY: number
    readonly samples: { readonly travel: number; readonly t: number }[]
    moved: boolean
}

function SheetContent({
    className,
    children,
    side = 'right',
    showCloseButton = true,
    closeLabel = 'Close',
    onClose,
    overlay = true,
    style,
    ...props
}: SheetPrimitive.Popup.Props & {
    side?: SheetSide
    showCloseButton?: boolean
    closeLabel?: string
    /** Also called when the close button is pressed, beside the primitive close. */
    onClose?: () => void
    /** Set to false for a non-modal sheet that leaves the page visible and usable. */
    overlay?: boolean
}) {
    const presence = React.useContext(SheetPresenceContext)
    const { reduce, spring, tween } = useMotionPrefs()
    const { vertical, dismissSign } = sideAxis(side)
    const panelRef = React.useRef<HTMLDivElement | null>(null)
    const track = useMotionValue(0)
    const dragRef = React.useRef<SheetDrag | null>(null)
    const enteredRef = React.useRef(false)
    const animationRef = React.useRef<{ stop: () => void } | null>(null)

    const panelSize = React.useCallback(() => {
        const panel = panelRef.current
        if (panel === null) return 0
        return vertical ? panel.offsetHeight : panel.offsetWidth
    }, [vertical])

    // The panel transform is driven by the Motion value; the primitive keeps
    // ownership of everything else (focus, escape, outside press).
    useMotionValueEvent(track, 'change', latest => {
        const panel = panelRef.current
        if (panel === null) return
        panel.style.transform = vertical ? `translateY(${latest}px)` : `translateX(${latest}px)`
    })

    // Enter: start exactly at the edge, then spring to rest on the heavily damped
    // sheet spring. Runs from the callback ref because the portal can mount
    // the panel a frame after this component; skipped under reduced motion.
    const scheduleEnter = React.useCallback(() => {
        if (reduce || enteredRef.current) return
        requestAnimationFrame(() => {
            if (enteredRef.current) return
            const size = panelSize()
            if (size === 0) return
            enteredRef.current = true
            track.set(dismissSign * size)
            animationRef.current = animate(track, 0, spring('sheet'))
        })
    }, [panelSize, reduce, spring, dismissSign, track])

    const setPanelRef = React.useCallback(
        (node: HTMLDivElement | null) => {
            panelRef.current = node
            if (node !== null) scheduleEnter()
        },
        [scheduleEnter]
    )

    // Exit: registered with the root, which delays unmounting until the panel
    // has traveled back out.
    React.useEffect(() => {
        if (!presence) return
        presence.registerExit(done => {
            const size = panelSize()
            if (reduce || size === 0) {
                done()
                return
            }
            // The root decides whether this exit may still finish the close
            // (a reopen mid-exit invalidates it); the panel always reports done.
            void animate(track, dismissSign * size, {
                duration: tween(0.2),
                ease: [0.4, 0, 1, 1],
            }).finished.then(done)
        })
        return () => presence.registerExit(null)
    }, [presence, panelSize, reduce, tween, dismissSign, track])

    // The gesture runs on window listeners instead of pointer capture:
    // capturing on pointerdown retargets the derived click to a common
    // ancestor, which killed every button inside the panel (the mobile
    // sidebar is a sheet). Window listeners see the whole gesture without
    // retargeting anything, so plain clicks reach their targets untouched.
    const dragCleanupRef = React.useRef<(() => void) | null>(null)
    React.useEffect(() => () => dragCleanupRef.current?.(), [])

    const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if (reduce || dragRef.current !== null) return
        if (event.pointerType === 'mouse' && event.button !== 0) return
        const target = event.target
        if (
            target instanceof HTMLElement &&
            target.closest('input, textarea, select, [contenteditable="true"]') !== null
        ) {
            return
        }
        const drag: SheetDrag = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            samples: [{ travel: 0, t: event.timeStamp }],
            moved: false,
        }
        dragRef.current = drag

        const onMove = (moveEvent: PointerEvent) => {
            if (dragRef.current !== drag || moveEvent.pointerId !== drag.pointerId) return
            const delta = vertical
                ? moveEvent.clientY - drag.startY
                : moveEvent.clientX - drag.startX
            if (!drag.moved && Math.abs(delta) < 4) return
            if (!drag.moved) {
                drag.moved = true
                // A native selection drag would cancel the pointer mid-gesture.
                if (panelRef.current) panelRef.current.style.userSelect = 'none'
            }
            drag.samples.push({ travel: delta, t: moveEvent.timeStamp })
            if (drag.samples.length > 12) drag.samples.shift()
            // Elastic follow: the panel trails the pointer toward the dismiss
            // edge and barely moves inward, so the sheet never crosses its edge.
            const towardDismiss = delta * dismissSign > 0
            track.set(delta * (towardDismiss ? DRAG_FOLLOW_TOWARD_DISMISS : DRAG_FOLLOW_INWARD))
        }

        const onEnd = (endEvent: PointerEvent, cancelled: boolean) => {
            if (dragRef.current !== drag || endEvent.pointerId !== drag.pointerId) return
            dragCleanupRef.current = null
            window.removeEventListener('pointermove', onMove)
            window.removeEventListener('pointerup', onUp)
            window.removeEventListener('pointercancel', onCancel)
            dragRef.current = null
            if (panelRef.current) panelRef.current.style.userSelect = ''
            if (!drag.moved) return
            // A drag that moved suppresses the trailing click, so releasing over
            // a link inside the panel navigates only when the panel was not dragged.
            const suppressClick = (clickEvent: MouseEvent) => {
                clickEvent.preventDefault()
                clickEvent.stopPropagation()
            }
            window.addEventListener('click', suppressClick, { once: true, capture: true })
            window.setTimeout(() => window.removeEventListener('click', suppressClick, true), 400)
            const delta = vertical ? endEvent.clientY - drag.startY : endEvent.clientX - drag.startX
            // Velocity over the trailing window, so a pause before lifting keeps
            // the real approach speed instead of a near-zero value.
            const last = drag.samples[drag.samples.length - 1]!
            const first = drag.samples.find(sample => sample.t >= last.t - 120) ?? drag.samples[0]!
            const elapsed = last.t - first.t
            const velocity = elapsed > 0 ? ((last.travel - first.travel) / elapsed) * 1000 : 0
            const offset = delta * dismissSign
            if (!cancelled && resolveSheetDismiss({ offset, velocity: velocity * dismissSign })) {
                presence?.requestClose()
                return
            }
            // Decide on the raw pointer travel, not the damped position: a 200px
            // drag only shows ~120px, and deciding on the damped value made the
            // gesture feel broken in the demo review.
            animate(track, 0, reduce ? { duration: 0.01 } : { ...SPRINGS.sheet, velocity })
        }
        const onUp = (upEvent: PointerEvent) => onEnd(upEvent, false)
        const onCancel = (cancelEvent: PointerEvent) => onEnd(cancelEvent, true)

        dragCleanupRef.current = () => {
            window.removeEventListener('pointermove', onMove)
            window.removeEventListener('pointerup', onUp)
            window.removeEventListener('pointercancel', onCancel)
            dragRef.current = null
        }
        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', onUp)
        window.addEventListener('pointercancel', onCancel)
    }

    return (
        <SheetPortal>
            {overlay ? <SheetOverlay /> : null}
            <SheetPrimitive.Popup
                ref={setPanelRef}
                data-slot="sheet-content"
                data-side={side}
                onPointerDown={handlePointerDown}
                onDragStart={event => {
                    // A native link/image drag would cancel the pointer mid-gesture.
                    if (dragRef.current !== null) event.preventDefault()
                }}
                style={style}
                className={cn(
                    'fixed z-50 flex flex-col gap-4 bg-popover bg-clip-padding text-sm text-popover-foreground shadow-overlay outline-none data-ending-style:data-closed:pointer-events-none data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm',
                    className
                )}
                {...props}>
                {children}
                {showCloseButton && (
                    <SheetPrimitive.Close
                        data-slot="sheet-close"
                        render={
                            // No tooltip: this button takes focus when the panel opens, so a tooltip
                            // would show on every open and swallow the first Escape.
                            <Button
                                aria-label={closeLabel}
                                onClick={onClose}
                                type="button"
                                variant="ghost"
                                className="absolute top-3 right-3"
                                size="icon-sm"
                            />
                        }>
                        <CloseIcon aria-hidden="true" />
                    </SheetPrimitive.Close>
                )}
            </SheetPrimitive.Popup>
        </SheetPortal>
    )
}

function SheetHeader({ className, ...props }: React.ComponentProps<'div'>) {
    return (
        <div
            data-slot="sheet-header"
            className={cn('flex flex-col gap-0.5 p-4', className)}
            {...props}
        />
    )
}

function SheetFooter({ className, ...props }: React.ComponentProps<'div'>) {
    return (
        <div
            data-slot="sheet-footer"
            className={cn('mt-auto flex flex-col gap-2 p-4', className)}
            {...props}
        />
    )
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
    return (
        <SheetPrimitive.Title
            data-slot="sheet-title"
            className={cn('font-heading text-base font-medium text-foreground', className)}
            {...props}
        />
    )
}

function SheetDescription({ className, ...props }: SheetPrimitive.Description.Props) {
    return (
        <SheetPrimitive.Description
            data-slot="sheet-description"
            className={cn('text-sm text-muted-foreground', className)}
            {...props}
        />
    )
}

export {
    Sheet,
    SheetTrigger,
    SheetClose,
    SheetContent,
    SheetHeader,
    SheetFooter,
    SheetTitle,
    SheetDescription,
}
