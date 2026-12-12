import { Alert, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up'
import { DangerTriangleIcon } from '@solar-icons/react/linear/danger-triangle'
import { InfoCircleIcon } from '@solar-icons/react/linear/info-circle'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { DashboardPageHeader } from '@/components/dashboard-page-header'
import { PageColumn } from '@/components/page-column'

/**
 * Settings anatomy (owner review, 2026-11-15; see DESIGN.md "Settings pages").
 * A page is a stack of sections; a section is a short heading and a card of
 * rows. A row is an icon, a title, a short description and, on the right, its
 * control, or a chevron when it opens somewhere else. Pages do not compose
 * their own variants of these. Extra detail goes to the info tooltip on the
 * title (`info`), shown on hover and focus, never to a paragraph under the
 * heading. Sections therefore take no description prop.
 */
/**
 * A status notice that clears itself after a few seconds (and on unmount), so
 * a "saved" line never lingers as stale state next to the value it describes.
 * Takes the place of a plain useState<string | null> notice.
 */
export function useTransientStatus(): readonly [string | null, (next: string | null) => void] {
    const [status, setStatus] = useState<string | null>(null)
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
    useEffect(
        () => () => {
            if (timer.current !== null) clearTimeout(timer.current)
        },
        []
    )
    return [
        status,
        (next: string | null) => {
            if (timer.current !== null) clearTimeout(timer.current)
            setStatus(next)
            if (next !== null) {
                timer.current = setTimeout(() => setStatus(null), 4_000)
            }
        },
    ] as const
}

export function SettingsPage({
    action,
    children,
    description,
    title,
}: {
    readonly action?: ReactNode
    readonly children: ReactNode
    readonly description?: string
    readonly title: string
}) {
    return (
        <main className="min-w-0 px-4 py-8 page-sm:px-6 page-lg:px-8 page-lg:py-10">
            <DashboardPageHeader
                action={action}
                column="reading"
                description={description}
                title={title}
            />
            <PageColumn className="space-y-10" variant="reading">
                {children}
            </PageColumn>
        </main>
    )
}

export function SettingsSection({
    action,
    children,
    id,
    info,
    title,
}: {
    readonly action?: ReactNode
    readonly children: ReactNode
    readonly id: string
    /** One short sentence of extra detail behind the title info icon (hover and focus). */
    readonly info?: string
    readonly title: string
}) {
    return (
        <section aria-labelledby={id} className="space-y-3" data-settings-section="true">
            <div className="flex items-end justify-between gap-4">
                <div className="min-w-0">
                    <div className="flex items-center gap-1">
                        <h2 id={id} className="text-sm font-semibold">
                            {title}
                        </h2>
                        {info ? (
                            <IconButton
                                label={info}
                                size="icon-sm"
                                variant="ghost"
                                className="size-6 text-muted-foreground hover:text-foreground">
                                <InfoCircleIcon aria-hidden="true" className="size-4" />
                            </IconButton>
                        ) : null}
                    </div>
                </div>
                {action}
            </div>
            {children}
        </section>
    )
}

export function SettingsCard({
    children,
    className,
    embedded = false,
}: {
    readonly children: ReactNode
    readonly className?: string
    readonly embedded?: boolean
}) {
    return (
        <div
            className={cn(
                embedded ? '[&>*]:px-0' : 'overflow-hidden rounded-lg bg-surface-raised py-1',
                className
            )}
            data-settings-card="true">
            {children}
        </div>
    )
}

/**
 * A short visible status or warning line for a section. Tooltips are only
 * for optional explanation: current state and source, warnings, irreversible
 * consequences and anything the person must act on stay visible here.
 */
export function SettingsStatusLine({
    children,
    warning = false,
}: {
    readonly children: ReactNode
    readonly warning?: boolean
}) {
    return (
        <p
            className={cn(
                'flex items-start gap-1.5 text-sm',
                warning ? 'font-medium' : 'text-muted-foreground'
            )}>
            {warning ? (
                <DangerTriangleIcon
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-state-attention"
                />
            ) : (
                <InfoCircleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            )}
            <span>{children}</span>
        </p>
    )
}

interface SettingsRowContent {
    readonly description?: ReactNode
    readonly icon?: ReactNode
    /** One short sentence of extra detail behind the title info icon (hover and focus). */
    readonly info?: string
    /** An identity (avatar, brand mark) shown at its own size instead of an icon. */
    readonly media?: ReactNode
    readonly title: ReactNode
}

function RowText({
    description,
    icon,
    info,
    media,
    title,
    htmlFor,
}: SettingsRowContent & { readonly htmlFor?: string }) {
    return (
        <span className="flex min-w-52 flex-1 items-center gap-3">
            {media ? <span className="shrink-0">{media}</span> : null}
            {icon && !media ? (
                <span
                    aria-hidden="true"
                    className="flex w-8 shrink-0 justify-center text-muted-foreground [&_svg]:size-[18px]">
                    {icon}
                </span>
            ) : null}
            <span className="min-w-0">
                <span className="flex items-center gap-1.5">
                    {htmlFor ? (
                        <label className="text-sm font-medium" htmlFor={htmlFor}>
                            {title}
                        </label>
                    ) : (
                        <span className="text-sm font-medium">{title}</span>
                    )}
                    {info ? (
                        <IconButton
                            label={info}
                            size="icon-sm"
                            variant="ghost"
                            className="size-6 shrink-0 text-muted-foreground hover:text-foreground">
                            <InfoCircleIcon aria-hidden="true" className="size-4" />
                        </IconButton>
                    ) : null}
                </span>
                {description ? (
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                        {description}
                    </span>
                ) : null}
            </span>
        </span>
    )
}

/** A row whose control acts in place: a switch, a select, a button. */
export function SettingsRow({
    control,
    htmlFor,
    ...content
}: SettingsRowContent & { readonly control?: ReactNode; readonly htmlFor?: string }) {
    return (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
            <RowText {...content} htmlFor={htmlFor} />
            {control ? <div className="min-w-0 max-w-full shrink-0">{control}</div> : null}
        </div>
    )
}

/** A row that opens somewhere else; external destinations say so with their icon. */
export function SettingsLinkRow({
    external = false,
    href,
    ...content
}: SettingsRowContent & { readonly external?: boolean; readonly href: string }) {
    return (
        <a
            className="flex items-center justify-between gap-6 px-4 py-3 outline-none transition-colors hover:bg-surface-hover focus-visible:bg-surface-hover"
            href={href}
            {...(external ? { rel: 'noreferrer', target: '_blank' } : {})}>
            <RowText {...content} />
            {external ? (
                <ArrowRightUpIcon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                />
            ) : (
                <AltArrowRightIcon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                />
            )}
        </a>
    )
}

/** Shared loading line for settings pages and sections; relies on parent stack spacing. */
export function SettingsLoadingState({
    inCard = false,
    label,
}: {
    readonly inCard?: boolean
    readonly label: string
}) {
    return (
        <p className={cn('text-sm text-muted-foreground', inCard && 'px-4 py-3')} role="status">
            {label}
        </p>
    )
}

/** Shared destructive alert for settings load or action errors, with optional retry. */
export function SettingsErrorState({
    message,
    onRetry,
    retryDisabled = false,
    retryLabel,
    title,
}: {
    readonly message: string
    readonly onRetry?: () => void
    readonly retryDisabled?: boolean
    readonly retryLabel?: string
    readonly title?: string
}) {
    return (
        <Alert variant="destructive">
            {title ? <AlertTitle>{title}</AlertTitle> : null}
            <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span>{message}</span>
                {onRetry && retryLabel ? (
                    <Button
                        className="shrink-0"
                        disabled={retryDisabled}
                        onClick={onRetry}
                        size="sm"
                        type="button"
                        variant="ghost">
                        <RefreshIcon aria-hidden="true" />
                        {retryLabel}
                    </Button>
                ) : null}
            </AlertDescription>
        </Alert>
    )
}
