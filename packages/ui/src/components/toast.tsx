// cspell:ignore frontmost
'use client'

import { Toast as ToastPrimitive, type ToastManagerAddOptions } from '@base-ui/react/toast'
import { CloseIcon as BoldCloseIcon } from '@solar-icons/react/bold/close'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { DangerTriangleIcon } from '@solar-icons/react/linear/danger-triangle'
import { InfoCircleIcon } from '@solar-icons/react/linear/info-circle'
import * as React from 'react'

import { cn } from '../lib/utils'
import { Button } from './button'
import { IconButton } from './icon-button'

const toastManager = ToastPrimitive.createToastManager()

/**
 * The identifier a message is filed under (QA1A-29). Saying the same thing twice is one
 * message, not two: it takes the place of the toast already on screen and restarts its timer.
 * A toast that carries an action is an offer about one object, so it keeps its own place.
 * Messages the manager cannot read as text are left to it.
 */
function toastMessageId(options: {
    readonly actionProps?: unknown
    readonly description?: React.ReactNode
    readonly title?: React.ReactNode
    readonly type?: string
}) {
    if (options.actionProps !== undefined) return null
    const { description, title, type } = options
    if (typeof title !== 'string') return null
    if (description !== undefined && description !== null && typeof description !== 'string') {
        return null
    }
    return ['toast', type ?? '', title, description ?? ''].join('\u0000')
}

const toast = {
    ...toastManager,
    add: <Data extends object = object>(options: ToastManagerAddOptions<Data>) => {
        const id = options.id ?? toastMessageId(options)
        return toastManager.add<Data>(id === null ? options : { ...options, id })
    },
}

function ToastProvider({ ...props }: ToastPrimitive.Provider.Props) {
    return <ToastPrimitive.Provider {...props} />
}

function ToastPortal({ ...props }: ToastPrimitive.Portal.Props) {
    return <ToastPrimitive.Portal data-slot="toast-portal" {...props} />
}

function ToastViewport({ className, ...props }: ToastPrimitive.Viewport.Props) {
    return (
        <ToastPrimitive.Viewport
            data-slot="toast-viewport"
            className={cn(
                'pointer-events-none fixed inset-x-4 bottom-4 z-50 mx-auto w-auto max-w-md outline-none sm:right-4 sm:left-auto sm:mx-0 sm:w-full',
                className
            )}
            {...props}
        />
    )
}

function Toast({ className, ...props }: ToastPrimitive.Root.Props) {
    return (
        <ToastPrimitive.Root
            data-slot="toast"
            className={cn(
                'group/toast pointer-events-auto absolute right-0 bottom-0 z-[calc(1000-var(--toast-index))] w-full origin-bottom rounded-lg bg-foreground text-background shadow-overlay will-change-transform outline-none select-none focus-visible:outline-2 focus-visible:outline-ring',
                '[--gap:0.5rem] [--height:var(--toast-height)] [--offset-y:calc(var(--toast-offset-y)*-1+calc(var(--toast-index)*var(--gap)*-1)+var(--toast-swipe-movement-y))]',
                'h-(--height) [transform:translateX(var(--toast-swipe-movement-x))_translateY(var(--offset-y))] [transition:transform_500ms_cubic-bezier(0.22,1,0.36,1),opacity_500ms,height_150ms]',
                'data-limited:pointer-events-none data-limited:opacity-0 data-starting-style:[transform:translateY(150%)]',
                '[&[data-ending-style]:not([data-limited]):not([data-swipe-direction])]:[transform:translateY(150%)]',
                'data-ending-style:data-[swipe-direction=down]:[transform:translateY(calc(var(--toast-swipe-movement-y)+150%))]',
                'data-ending-style:data-[swipe-direction=left]:[transform:translateX(calc(var(--toast-swipe-movement-x)-150%))_translateY(var(--offset-y))]',
                'data-ending-style:data-[swipe-direction=right]:[transform:translateX(calc(var(--toast-swipe-movement-x)+150%))_translateY(var(--offset-y))]',
                'data-ending-style:data-[swipe-direction=up]:[transform:translateY(calc(var(--toast-swipe-movement-y)-150%))]',
                'data-expanded:data-ending-style:data-[swipe-direction=down]:[transform:translateY(calc(var(--toast-swipe-movement-y)+150%))]',
                'data-expanded:data-ending-style:data-[swipe-direction=left]:[transform:translateX(calc(var(--toast-swipe-movement-x)-150%))_translateY(var(--offset-y))]',
                'data-expanded:data-ending-style:data-[swipe-direction=right]:[transform:translateX(calc(var(--toast-swipe-movement-x)+150%))_translateY(var(--offset-y))]',
                'data-expanded:data-ending-style:data-[swipe-direction=up]:[transform:translateY(calc(var(--toast-swipe-movement-y)-150%))]',
                className
            )}
            {...props}
        />
    )
}

function ToastContent({ className, ...props }: ToastPrimitive.Content.Props) {
    return (
        <ToastPrimitive.Content
            data-slot="toast-content"
            className={cn('flex h-full items-center gap-3 overflow-hidden p-4', className)}
            {...props}
        />
    )
}

function ToastTitle({ className, ...props }: ToastPrimitive.Title.Props) {
    return (
        <ToastPrimitive.Title
            data-slot="toast-title"
            className={cn('text-sm font-medium text-pretty', className)}
            {...props}
        />
    )
}

function ToastDescription({ className, ...props }: ToastPrimitive.Description.Props) {
    return (
        <ToastPrimitive.Description
            data-slot="toast-description"
            className={cn('text-sm text-background/75 text-pretty', className)}
            {...props}
        />
    )
}

function ToastAction({
    className,
    render = <Button variant="outline" size="sm" />,
    ...props
}: ToastPrimitive.Action.Props) {
    return (
        <ToastPrimitive.Action
            data-slot="toast-action"
            render={render}
            className={cn(
                'shrink-0 border-background/30 bg-transparent text-background hover:bg-background/10 hover:text-background',
                className
            )}
            {...props}
        />
    )
}

function ToastClose({
    className,
    children,
    'aria-label': label = 'Close toast',
    render = <IconButton label={label} variant="ghost" size="icon-sm" />,
    ...props
}: ToastPrimitive.Close.Props) {
    return (
        <ToastPrimitive.Close
            data-slot="toast-close"
            aria-label={label}
            render={render}
            className={cn(
                "relative shrink-0 text-background/70 after:absolute after:-inset-2 after:content-[''] hover:bg-background/10 hover:text-background dark:hover:bg-background/10",
                className
            )}
            {...props}>
            {children ?? <BoldCloseIcon aria-hidden="true" />}
        </ToastPrimitive.Close>
    )
}

function ToastIcon({ type }: { type: string | undefined }) {
    let icon: React.ReactNode = null

    if (type === 'success') {
        icon = <CheckIcon aria-hidden="true" />
    }

    if (type === 'info') {
        icon = <InfoCircleIcon aria-hidden="true" />
    }

    if (type === 'warning') {
        icon = <DangerTriangleIcon aria-hidden="true" />
    }

    if (type === 'error') {
        icon = <CloseIcon aria-hidden="true" />
    }

    if (!icon) {
        return null
    }

    return (
        <span
            data-slot="toast-icon"
            className={cn(
                'flex shrink-0 self-start [&_svg]:pointer-events-none [&_svg]:size-5',
                type === 'success' && 'text-green-300 dark:text-green-700',
                type === 'error' && 'text-red-300 dark:text-red-700',
                type === 'warning' && 'text-amber-300 dark:text-amber-700',
                type === 'info' && 'text-blue-300 dark:text-blue-700'
            )}>
            {icon}
        </span>
    )
}

function ToastList({ closeLabel }: { closeLabel: string }) {
    const { toasts } = ToastPrimitive.useToastManager()

    return toasts.map(toastItem => (
        <Toast key={toastItem.id} toast={toastItem}>
            <ToastContent>
                <ToastIcon type={toastItem.type} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <ToastTitle />
                    <ToastDescription />
                </div>
                <ToastAction />
                <ToastClose aria-label={closeLabel} />
            </ToastContent>
        </Toast>
    ))
}

/**
 * One stack, next to the corner the actions live in, and three messages at most: each one is
 * read in full, the newest nearest the corner, and a fourth replaces the oldest (QA1A-29).
 */
function Toaster({
    children,
    toastManager = toast,
    closeLabel = 'Dismiss message',
    limit = 3,
    viewportLabel = 'Transient messages',
    ...props
}: ToastPrimitive.Provider.Props & {
    closeLabel?: string
    limit?: number
    viewportLabel?: string
}) {
    return (
        <ToastProvider limit={limit} toastManager={toastManager} {...props}>
            {children}
            <ToastPortal>
                <ToastViewport aria-label={viewportLabel}>
                    <ToastList closeLabel={closeLabel} />
                </ToastViewport>
            </ToastPortal>
        </ToastProvider>
    )
}

const createToastManager = ToastPrimitive.createToastManager
const useToastManager = ToastPrimitive.useToastManager

export {
    Toaster,
    Toast,
    ToastAction,
    ToastClose,
    ToastContent,
    ToastDescription,
    ToastPortal,
    ToastProvider,
    ToastTitle,
    ToastViewport,
    createToastManager,
    toast,
    useToastManager,
}
