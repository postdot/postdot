'use client'

import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { CloseIcon } from '@solar-icons/react/linear/close'
import * as React from 'react'

import { cn } from '../lib/utils'
import { Button } from './button'
import { DialogCloseLabel } from './dialog-close-label'

/**
 * One dialog specification (ADR-103 §2, audit S10). A dialog is a scrim, a panel
 * with one padding and one of three widths chosen by its job: a short
 * confirmation, a form, or a wide editing surface. Callers never pass their own
 * `max-w-*`, and the footer shares the panel's padding so its buttons line up
 * with the fields above them.
 */
export type DialogSize = 'confirm' | 'form' | 'wide' | 'editor'
export type DialogPadding = 'default' | 'none'

const dialogSizes: Record<DialogSize, string> = {
    confirm: 'sm:max-w-md',
    form: 'sm:max-w-2xl',
    wide: 'sm:max-w-5xl',
    // Canvas editors take nearly the whole viewport; the panel height still
    // comes from the caller, capped by the shared max-h in DialogContent.
    editor: 'sm:max-w-[calc(100vw-2rem)]',
}

// The footer only needs to know whether the panel supplies the horizontal
// padding: when it does not, the footer brings its own and skips the bleed.
const DialogPaddingContext = React.createContext<DialogPadding>('default')

function Dialog({ ...props }: DialogPrimitive.Root.Props) {
    return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
    return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
    return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
    return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({ className, ...props }: DialogPrimitive.Backdrop.Props) {
    return (
        <DialogPrimitive.Backdrop
            data-slot="dialog-overlay"
            className={cn(
                'fixed inset-0 isolate z-50 bg-black/30 duration-(--duration-normal) ease-(--ease-out-quart) dark:bg-black/55 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 data-closed:pointer-events-none',
                className
            )}
            {...props}
        />
    )
}

/**
 * Reads, while the panel first renders, what had the focus. A field with
 * `autoFocus` takes the focus as the panel is inserted, before the primitive
 * looks at where it came from: the primitive then remembers that field, which
 * is gone when the dialog closes, and the focus fell back to the page.
 */
function RememberOpener({ opener }: { opener: React.RefObject<Element | null> }) {
    const [focused] = React.useState(() => document.activeElement)
    React.useLayoutEffect(() => {
        opener.current = focused
    }, [focused, opener])
    return null
}

function DialogContent({
    className,
    children,
    contentTransition = true,
    dimParent = false,
    finalFocus,
    ref,
    padding = 'default',
    showCloseButton = true,
    size = 'confirm',
    ...props
}: DialogPrimitive.Popup.Props & {
    padding?: DialogPadding
    showCloseButton?: boolean
    size?: DialogSize
    /** Set to false when the surface runs its own enter and exit motion. */
    contentTransition?: boolean
    /** Dims the dialog underneath too, for a question asked over a full-screen surface. */
    dimParent?: boolean
}) {
    const closeLabel = React.useContext(DialogCloseLabel)
    const opener = React.useRef<Element | null>(null)
    const panel = React.useRef<HTMLDivElement | null>(null)

    const setPanel = React.useCallback(
        (element: HTMLDivElement | null) => {
            panel.current = element
            if (typeof ref === 'function') return ref(element)
            if (ref) ref.current = element
        },
        [ref]
    )

    function returnToOpener() {
        const active = document.activeElement
        // Something else took the focus while the dialog was closing: leave it there.
        if (active !== null && active !== document.body && !panel.current?.contains(active)) {
            return false
        }
        const element = opener.current
        return element instanceof HTMLElement && element !== document.body && element.isConnected
            ? element
            : true
    }

    return (
        <DialogPortal>
            <DialogOverlay forceRender={dimParent} />
            <DialogPrimitive.Popup
                ref={setPanel}
                finalFocus={finalFocus ?? returnToOpener}
                data-slot="dialog-content"
                data-dialog-size={size}
                className={cn(
                    'fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-x-hidden overflow-y-auto rounded-lg border border-border bg-popover text-sm text-popover-foreground shadow-overlay outline-none [scroll-padding-bottom:5rem] data-closed:pointer-events-none',
                    contentTransition &&
                        'duration-(--duration-normal) ease-(--ease-out-quart) data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95',
                    dialogSizes[size],
                    padding === 'default' ? 'p-5' : 'p-0',
                    className
                )}
                {...props}>
                <RememberOpener opener={opener} />
                <DialogPaddingContext.Provider value={padding}>
                    {children}
                </DialogPaddingContext.Provider>
                {showCloseButton && (
                    <DialogPrimitive.Close
                        data-slot="dialog-close"
                        render={
                            // No tooltip: this button takes focus when the panel opens, so a tooltip
                            // would show on every open and swallow the first Escape.
                            <Button
                                aria-label={closeLabel}
                                variant="ghost"
                                className="fixed top-2 end-2"
                                size="icon-sm"
                            />
                        }>
                        <CloseIcon aria-hidden="true" />
                    </DialogPrimitive.Close>
                )}
            </DialogPrimitive.Popup>
        </DialogPortal>
    )
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
    return (
        <div
            data-slot="dialog-header"
            className={cn('flex flex-col gap-2', className)}
            {...props}
        />
    )
}

// Sticky with z-10 so actions stay visible in a scrolling popup and paint above
// scroll-region fades that would otherwise wash the buttons out. The band bleeds
// to the panel edge, and its inner padding equals the panel's, so buttons sit on
// the same column as the fields (audit S10).
function DialogFooter({
    className,
    showCloseButton = false,
    children,
    ...props
}: React.ComponentProps<'div'> & {
    showCloseButton?: boolean
}) {
    const padding = React.useContext(DialogPaddingContext)
    return (
        <div
            data-slot="dialog-footer"
            className={cn(
                'sticky bottom-0 z-10 flex flex-col-reverse gap-2 rounded-b-lg bg-popover px-5 pt-3 pb-5 sm:flex-row sm:justify-end',
                // A sticky box stops at its scroller's padding: reach past it to the edge.
                padding === 'default' && '-bottom-5 -mx-5 -mb-5',
                className
            )}
            {...props}>
            {children}
            {showCloseButton && (
                <DialogPrimitive.Close render={<Button variant="outline" />}>
                    Close
                </DialogPrimitive.Close>
            )}
        </div>
    )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
    return (
        <DialogPrimitive.Title
            data-slot="dialog-title"
            className={cn('font-heading text-base leading-none font-medium', className)}
            {...props}
        />
    )
}

function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
    return (
        <DialogPrimitive.Description
            data-slot="dialog-description"
            className={cn(
                'text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground',
                className
            )}
            {...props}
        />
    )
}

export {
    Dialog,
    DialogClose,
    DialogCloseLabel,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogOverlay,
    DialogPortal,
    DialogTitle,
    DialogTrigger,
}
