import { Button, buttonVariants } from '@postdot/ui/components/button'
import { Disclosure } from '@postdot/ui/components/disclosure'
import { IconButton } from '@postdot/ui/components/icon-button'
import {
    Popover,
    PopoverClose,
    PopoverContent,
    PopoverTitle,
    PopoverTrigger,
} from '@postdot/ui/components/popover'
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up'
import { ArrowUpIcon } from '@solar-icons/react/linear/arrow-up'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { api, formatApiError, type LatestRelease } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { isNewerVersion } from '@/lib/update-notice'
import * as m from '@/paraglide/messages.js'

const site = 'https://postdot.app'

/**
 * A quiet notice for the person who can actually upgrade. This server makes the check, so an
 * installation without access to GitHub and one that turned the check off are both silent, and
 * no browser ever talks to GitHub (ADR-108).
 */
export function UpdateNotice({ isInstanceAdmin }: { readonly isInstanceAdmin: boolean }) {
    useLanguage()
    const queryClient = useQueryClient()
    const [pillOpen, setPillOpen] = useState(false)
    const [iconOpen, setIconOpen] = useState(false)
    const [dismissed, setDismissed] = useState(false)

    const settings = useQuery({
        queryKey: ['installation-update-settings'],
        queryFn: api.getUpdateSettings,
        enabled: isInstanceAdmin,
        staleTime: 5 * 60_000,
    })
    const running = useQuery({
        queryKey: ['application-release'],
        queryFn: api.getReleaseInfo,
        enabled: isInstanceAdmin,
        staleTime: 5 * 60_000,
    })
    const notices = useQuery({
        queryKey: ['update-notice'],
        queryFn: api.getUpdateNotice,
        enabled: isInstanceAdmin,
        staleTime: 5 * 60_000,
    })
    const latest = useQuery({
        queryKey: ['latest-release'],
        queryFn: api.getUpdateStatus,
        enabled: isInstanceAdmin && settings.data?.checkForUpdates === true,
        staleTime: 6 * 60 * 60_000,
        retry: false,
    })

    if (!isInstanceAdmin) return null
    // Turning the check off in Settings takes the pill with it, without waiting for a reload.
    if (settings.data?.checkForUpdates === false) return null
    const current = running.data?.version ?? null
    const found: LatestRelease | null = latest.data?.latest ?? null
    if (current === null || found === null || dismissed) return null
    if (!isNewerVersion(found.version, current)) return null
    if ((notices.data?.dismissedVersions ?? []).includes(found.version)) return null

    async function dismiss(version: string) {
        try {
            queryClient.setQueryData(['update-notice'], await api.dismissUpdateNotice(version))
            setDismissed(true)
            setPillOpen(false)
            setIconOpen(false)
        } catch (error) {
            // The notice stays: a failed dismissal must not hide the release for this person.
            console.warn(formatApiError(error))
        }
    }

    return (
        <>
            {/*
             * A narrow header has no width to spare, so the notice is an icon there and the
             * project name keeps its space. The same popover opens from either trigger.
             */}
            <Popover open={iconOpen} onOpenChange={setIconOpen}>
                <PopoverTrigger
                    render={
                        <IconButton
                            label={m.update_notice_available_title({ version: found.version })}
                            size="icon"
                            variant="ghost"
                            className="rounded-full bg-surface-raised text-foreground/75 hover:bg-surface-hover hover:text-foreground sm:hidden"
                        />
                    }>
                    <span aria-hidden="true" className="relative">
                        <ArrowUpIcon className="size-4" />
                        <span className="absolute -top-1 -right-1 size-1.5 rounded-full bg-muted-foreground" />
                    </span>
                </PopoverTrigger>
                <NoticePopover
                    current={current}
                    found={found}
                    onDismiss={() => void dismiss(found.version)}
                />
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
                            className="h-8 rounded-full bg-surface-raised px-3 text-xs font-medium text-foreground/75 hover:bg-surface-hover hover:text-foreground max-sm:hidden"
                        />
                    }>
                    {m.update_notice_available({ version: found.version })}
                </PopoverTrigger>
                <NoticePopover
                    current={current}
                    found={found}
                    onDismiss={() => void dismiss(found.version)}
                />
            </Popover>
        </>
    )
}

function NoticePopover({
    current,
    found,
    onDismiss,
}: {
    readonly current: string
    readonly found: LatestRelease
    readonly onDismiss: () => void
}) {
    return (
        <PopoverContent align="end" className="w-80">
            <div className="flex items-start justify-between gap-3">
                <PopoverTitle>
                    {m.update_notice_available_title({ version: found.version })}
                </PopoverTitle>
                <PopoverClose
                    render={
                        <IconButton
                            label={m.common_close()}
                            size="icon-sm"
                            variant="ghost"
                            tooltip={false}
                            className="-mt-1 -me-1 shrink-0"
                        />
                    }>
                    <CloseIcon aria-hidden="true" />
                </PopoverClose>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
                {m.update_notice_jump({ running: current })}
            </p>
            {found.summary === '' ? null : (
                <Disclosure
                    className="mt-2"
                    summary={<>{m.update_notice_whats_new_title()}</>}
                    summaryClassName="cursor-pointer text-sm font-medium">
                    <p className="mt-1 text-sm text-muted-foreground" data-update-summary="true">
                        {found.summary}
                    </p>
                </Disclosure>
            )}
            <a
                className="mt-2 flex h-7 items-center gap-1.5 text-sm text-link hover:underline"
                href={`${site}/docs/releases`}
                rel="noreferrer"
                target="_blank">
                {m.update_notice_guide()}
                <ArrowRightUpIcon aria-hidden="true" className="size-4" />
            </a>
            <div className="mt-3 flex items-center gap-2">
                <a
                    className={buttonVariants({ variant: 'default', size: 'sm' })}
                    href={found.notesUrl}
                    rel="noreferrer"
                    target="_blank">
                    {m.update_notice_notes()}
                    <ArrowRightUpIcon aria-hidden="true" className="size-4" />
                </a>
                <Button variant="ghost" size="sm" onClick={onDismiss}>
                    {m.update_notice_dismiss()}
                </Button>
            </div>
        </PopoverContent>
    )
}
