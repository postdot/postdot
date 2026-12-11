import { Button, buttonVariants } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import {
    Popover,
    PopoverClose,
    PopoverContent,
    PopoverTitle,
    PopoverTrigger,
} from '@postdot/ui/components/popover'
import { ChartSquareIcon } from '@solar-icons/react/linear/chart-square'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

import { api, formatApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const queryKey = ['installation-usage-telemetry'] as const

/**
 * A quiet one-time notice for installation administrators (SPEC-024), in the
 * top bar like the update notice. It stays until one administrator dismisses
 * it for the whole installation, then never returns. A failure to load or to
 * dismiss leaves the notice in place without disturbing the page underneath.
 */
export function UsageTelemetryNotice({ isInstanceAdmin }: { readonly isInstanceAdmin: boolean }) {
    useLanguage()
    const queryClient = useQueryClient()
    const [pillOpen, setPillOpen] = useState(false)
    const [iconOpen, setIconOpen] = useState(false)
    const [dismissed, setDismissed] = useState(false)
    const [pending, setPending] = useState(false)
    const settings = useQuery({
        queryKey,
        queryFn: api.getUsageTelemetrySettings,
        enabled: isInstanceAdmin,
        staleTime: 5 * 60_000,
    })
    const recordedShown = useRef(false)
    const visible =
        isInstanceAdmin &&
        settings.data !== undefined &&
        settings.data.noticeDismissedAt === null &&
        !dismissed

    // The first showing is recorded once; nothing sends before it (SPEC-024).
    useEffect(() => {
        if (!visible || recordedShown.current) return
        recordedShown.current = true
        void api
            .recordUsageTelemetryNoticeShown()
            .then(result => {
                queryClient.setQueryData(queryKey, (current: unknown) =>
                    current === undefined
                        ? current
                        : {
                              ...(current as Record<string, unknown>),
                              noticeShownAt: result.noticeShownAt,
                          }
                )
            })
            .catch((error: unknown) => {
                recordedShown.current = false
                console.warn(formatApiError(error))
            })
    }, [visible, queryClient])

    if (!visible) return null

    async function dismiss() {
        setPending(true)
        try {
            const result = await api.dismissUsageTelemetryNotice()
            queryClient.setQueryData(queryKey, (current: unknown) =>
                current === undefined
                    ? current
                    : {
                          ...(current as Record<string, unknown>),
                          noticeDismissedAt: result.noticeDismissedAt,
                      }
            )
            setDismissed(true)
            setPillOpen(false)
            setIconOpen(false)
        } catch (error) {
            // The notice stays: a failed dismissal must not hide the choice.
            console.warn(formatApiError(error))
        } finally {
            setPending(false)
        }
    }

    return (
        <>
            {/* The header already carries the update notice, so this second
                notice joins it only where width allows: an icon on narrow
                windows, the pill on wide ones, and nothing on phones, where
                the settings panel itself carries the disclosure. The same
                popover opens from either trigger. */}
            <Popover open={iconOpen} onOpenChange={setIconOpen}>
                <PopoverTrigger
                    render={
                        <IconButton
                            label={m.usage_telemetry_notice_title()}
                            size="icon"
                            variant="ghost"
                            className="rounded-full bg-surface-raised text-foreground/75 hover:bg-surface-hover hover:text-foreground max-sm:hidden lg:hidden"
                        />
                    }>
                    <ChartSquareIcon className="size-4" />
                </PopoverTrigger>
                <NoticePopover onDismiss={() => void dismiss()} pending={pending} />
            </Popover>

            <Popover open={pillOpen} onOpenChange={setPillOpen}>
                <PopoverTrigger
                    openOnHover
                    delay={150}
                    closeDelay={120}
                    render={
                        <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 rounded-full bg-surface-raised px-3 text-xs font-medium text-foreground/75 hover:bg-surface-hover hover:text-foreground max-lg:hidden"
                        />
                    }>
                    {m.usage_telemetry_title()}
                </PopoverTrigger>
                <NoticePopover onDismiss={() => void dismiss()} pending={pending} />
            </Popover>
        </>
    )
}

function NoticePopover({
    onDismiss,
    pending,
}: {
    readonly onDismiss: () => void
    readonly pending: boolean
}) {
    return (
        <PopoverContent align="end" className="w-80">
            <div className="flex items-start justify-between gap-3">
                <PopoverTitle>{m.usage_telemetry_notice_title()}</PopoverTitle>
                <PopoverClose
                    render={
                        <IconButton
                            label={m.common_close()}
                            size="icon-sm"
                            variant="ghost"
                            tooltip={false}
                            className="-mt-1 -mr-1 shrink-0"
                        />
                    }>
                    <CloseIcon aria-hidden="true" />
                </PopoverClose>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{m.usage_telemetry_notice_body()}</p>
            <div className="mt-3 flex items-center gap-2">
                <Link
                    className={buttonVariants({ variant: 'default', size: 'sm' })}
                    to="/dashboard/settings/general"
                    hash="usage-telemetry">
                    {m.usage_telemetry_notice_review()}
                </Link>
                <Button variant="ghost" size="sm" disabled={pending} onClick={onDismiss}>
                    {m.usage_telemetry_notice_dismiss()}
                </Button>
            </div>
        </PopoverContent>
    )
}
