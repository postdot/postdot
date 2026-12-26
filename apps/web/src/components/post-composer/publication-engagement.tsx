import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { DropdownMenuItem } from '@postdot/ui/components/dropdown-menu'
import { toast } from '@postdot/ui/components/toast'
import { useQueries } from '@tanstack/react-query'
import { useState } from 'react'

import { api, ApiError } from '@/lib/api'
import { projectQueryKeys } from '@/lib/project-query-keys'
import { randomId } from '@/lib/random-id'
import * as m from '@/paraglide/messages.js'

const actions = ['like', 'repost'] as const
type Action = (typeof actions)[number]
type Details = Awaited<ReturnType<typeof api.getPublicationPlatformEngagement>>

type Labeler = (action: Action, active: boolean) => string

function actionLabel(action: Action, active: boolean, platform: string, label?: Labeler) {
    if (label) return label(action, active)
    if (action === 'like')
        return active
            ? m.publication_engagement_unlike({ platform })
            : m.publication_engagement_like({ platform })
    return active
        ? m.publication_engagement_undo_repost({ platform })
        : m.publication_engagement_repost({ platform })
}

function reasonLabel(reason: string | null) {
    switch (reason) {
        case null:
            return undefined
        case 'platform_review_required':
            return m.platform_review_instruction()
        case 'reconnect_required':
        case 'authentication_required':
            return m.publication_engagement_reconnect()
        case 'community_management_required':
            return m.publication_engagement_approved_app()
        case 'destination_changed':
            return m.publication_engagement_destination()
        case 'rate_limited':
            return m.publication_engagement_rate_limit()
        case 'announcement_required':
            return m.publication_engagement_announcement()
        case 'repost_visibility_restricted':
            return m.publication_engagement_visibility_restricted()
        case 'permission_required':
            return m.publication_engagement_permission()
        case 'previous_repost_uncertain':
            return m.publication_engagement_uncertain()
        case 'undo_unsupported':
            return m.publication_engagement_one_way()
        default:
            return m.publication_engagement_failed()
    }
}

export function usePublicationEngagement(options: {
    projectId: string
    publicationId: string
    platform: string
    label?: Labeler
    blocked: boolean
    getAccessEpoch: () => number
    onAccessRefused: () => void
    onRefresh: () => Promise<unknown>
}) {
    const { projectId, publicationId, platform } = options
    const [opened, setOpened] = useState(false)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string>()
    const [confirmation, setConfirmation] = useState<{
        action: Action
        details: Details
        requestId: string
    } | null>(null)
    const details = useQueries({
        queries: actions.map(action => ({
            queryKey: [...projectQueryKeys.publicationEngagement(projectId), publicationId, action],
            queryFn: () =>
                api.getPublicationPlatformEngagement(projectId, publicationId, action, true),
            enabled: opened,
            retry: false,
            refetchOnWindowFocus: false,
            // Asked of the platform, which may charge for it: not at every opening of the menu.
            staleTime: 30_000,
        })),
    })
    async function confirm() {
        if (!confirmation?.details.externalId || pending || error || options.blocked) return
        const epoch = options.getAccessEpoch()
        setPending(true)
        try {
            const outcome = await api.setPublicationPlatformEngagement(projectId, publicationId, {
                action: confirmation.action,
                active: !confirmation.details.active,
                requestId: confirmation.requestId,
                expectedExternalId: confirmation.details.externalId,
                expectedRevision: confirmation.details.revision,
            })
            if (epoch !== options.getAccessEpoch()) return
            if (outcome.state === 'updated') {
                setConfirmation(null)
                toast.add({ title: m.publication_engagement_updated(), type: 'success' })
            } else {
                setError(
                    outcome.state === 'uncertain'
                        ? m.publication_engagement_uncertain()
                        : reasonLabel(outcome.code)
                )
            }
            // The menu names the opposite action once this one is done: it reads that again itself.
            await Promise.all([...details.map(query => query.refetch()), options.onRefresh()])
        } catch (caught) {
            if (epoch !== options.getAccessEpoch()) return
            if (caught instanceof ApiError && [403, 404].includes(caught.status))
                options.onAccessRefused()
            setError(
                caught instanceof ApiError
                    ? reasonLabel(caught.code)
                    : m.publication_engagement_uncertain()
            )
        } finally {
            setPending(false)
        }
    }

    return {
        pending,
        setOpened,
        items: actions.map((action, index) => {
            const item = details[index]?.data
            // Hide actions this destination cannot offer, such as crossposting outside an
            // announcement channel, instead of listing them disabled.
            if (!item || item.reason === 'unsupported' || item.reason === 'announcement_required')
                return null
            const oneWay = item.active && !item.canUndo
            const reason = oneWay ? m.publication_engagement_one_way() : reasonLabel(item.reason)
            return (
                <DropdownMenuItem
                    key={action}
                    className="flex-col items-start"
                    data-publication-action={action}
                    disabled={
                        options.blocked ||
                        pending ||
                        details[index]?.isFetching ||
                        !!reason ||
                        !item.externalId
                    }
                    onClick={() => {
                        setError(undefined)
                        setConfirmation({ action, details: item, requestId: randomId() })
                    }}>
                    <span>
                        {actionLabel(action, item.active && item.canUndo, platform, options.label)}
                    </span>
                    {reason ? <span className="max-w-52 text-xs">{reason}</span> : null}
                </DropdownMenuItem>
            )
        }),
        dialog(channel: string, thread: boolean) {
            if (!confirmation) return null
            const label = actionLabel(
                confirmation.action,
                confirmation.details.active,
                platform,
                options.label
            )
            return (
                <Dialog
                    open
                    onOpenChange={open => {
                        if (!open && !pending) setConfirmation(null)
                    }}>
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>{label}</DialogTitle>
                            <DialogDescription>
                                {m.publication_engagement_confirm({ channel })}
                            </DialogDescription>
                        </DialogHeader>
                        {thread ? (
                            <p className="text-sm text-muted-foreground">
                                {m.publication_engagement_thread()}
                            </p>
                        ) : null}
                        {confirmation.details.metered ? (
                            <p className="text-sm text-muted-foreground">
                                {m.publication_engagement_metered()}
                            </p>
                        ) : null}
                        {!confirmation.details.canUndo ? (
                            <p className="text-sm text-muted-foreground">
                                {m.publication_engagement_one_way()}
                            </p>
                        ) : null}
                        {error ? (
                            <p role="alert" className="text-sm text-destructive-foreground">
                                {error}
                            </p>
                        ) : null}
                        <DialogFooter>
                            <Button
                                type="button"
                                disabled={pending || !!error || options.blocked}
                                onClick={() => void confirm()}>
                                {label}
                            </Button>
                        </DialogFooter>
                    </DialogContent>
                </Dialog>
            )
        },
    }
}
