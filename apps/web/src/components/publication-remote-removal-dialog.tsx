import { Button, buttonVariants } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { toast } from '@postdot/ui/components/toast'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'

import { api, ApiError, formatApiError, type Publication } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export function PublicationRemoteRemovalDialog({
    channelId,
    channelLabel,
    error,
    isThread = false,
    onConfirm,
    onOpenChange,
    open,
    pending,
    platformName,
    platformNote,
    projectId,
    requiresReconnect = false,
}: {
    readonly channelId: string
    readonly channelLabel: string
    readonly error?: string | null
    readonly isThread?: boolean
    readonly onConfirm: () => Promise<void>
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
    readonly pending: boolean
    readonly platformName: string
    readonly platformNote?: string
    readonly projectId: string
    readonly requiresReconnect?: boolean
}) {
    useLanguage()

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-md" data-publication-remote-removal-dialog="true">
                <DialogHeader>
                    <DialogTitle>
                        {m.publication_remote_removal_title({ platform: platformName })}
                    </DialogTitle>
                    <DialogDescription>
                        {m.publication_remote_removal_description({
                            platform: platformName,
                            channel: channelLabel,
                        })}
                    </DialogDescription>
                </DialogHeader>
                {isThread ? (
                    <p className="text-sm text-muted-foreground">
                        {m.publication_remote_removal_thread_note({ platform: platformName })}
                    </p>
                ) : null}
                {platformNote ? (
                    <p className="text-sm text-muted-foreground">{platformNote}</p>
                ) : null}
                {error ? (
                    <div className="space-y-2" role="alert">
                        <p className="text-sm text-state-failed">{error}</p>
                        {requiresReconnect ? (
                            <Link
                                data-publication-remote-removal-reconnect="true"
                                className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                                to="/dashboard/projects/$projectId/channels"
                                params={{ projectId }}
                                hash={`publisher-connection-${channelId}`}
                                onClick={() => onOpenChange(false)}>
                                {m.publication_reconnect_channel()}
                            </Link>
                        ) : null}
                    </div>
                ) : null}
                <DialogFooter>
                    <Button
                        type="button"
                        variant="ghost"
                        onClick={() => onOpenChange(false)}
                        disabled={pending}>
                        {m.common_cancel()}
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        data-publication-remote-removal-confirm="true"
                        disabled={pending}
                        aria-busy={pending}
                        onClick={() => void onConfirm()}>
                        {pending
                            ? m.publication_remote_removal_removing({ platform: platformName })
                            : m.publication_remote_removal_confirm({ platform: platformName })}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

/**
 * State and confirmation of "Delete on {platform}" for one published channel, shared by every
 * surface that offers it (the post page, the calendar quick view). It renders the dialog itself.
 */
export function usePublicationRemoteRemoval({
    publication,
    platformName,
    getAccessEpoch = () => 0,
    onRefresh,
    onAccessRefused,
}: {
    readonly publication: Pick<Publication, 'id' | 'projectId' | 'externalId'>
    readonly platformName: string | undefined
    readonly getAccessEpoch?: () => number
    readonly onRefresh: () => Promise<unknown>
    readonly onAccessRefused?: () => void
}) {
    const [open, setOpen] = useState(false)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [requiresReconnect, setRequiresReconnect] = useState(false)

    function start() {
        setError(null)
        setRequiresReconnect(false)
        setOpen(true)
    }

    function changeOpen(nextOpen: boolean) {
        if (pending) return
        setOpen(nextOpen)
        if (!nextOpen) {
            setError(null)
            setRequiresReconnect(false)
        }
    }

    async function confirm() {
        if (!platformName || pending) return
        const epoch = getAccessEpoch()
        setPending(true)
        setError(null)
        setRequiresReconnect(false)
        try {
            const response = await api.removePublicationFromPlatform(
                publication.projectId,
                publication.id,
                publication.externalId ? { expectedExternalId: publication.externalId } : undefined
            )
            if (getAccessEpoch() !== epoch) return
            await onRefresh()
            if (getAccessEpoch() !== epoch) return
            if (response.remoteRemoval.state === 'removed') {
                setOpen(false)
                toast.add({
                    title: m.publication_remote_removal_toast_removed({ platform: platformName }),
                    type: 'success',
                })
            } else {
                setError(
                    response.remoteRemoval.requiresReconnect
                        ? response.remoteRemoval.errorCode === 'delete_permission_required'
                            ? m.publication_remote_removal_reconnect({ platform: platformName })
                            : m.publication_remote_removal_reconnect_continue()
                        : response.remoteRemoval.state === 'ambiguous'
                          ? m.publication_remote_removal_ambiguous({ platform: platformName })
                          : (response.remoteRemoval.errorMessage ??
                            m.publication_remote_removal_failed({ platform: platformName }))
                )
                setRequiresReconnect(response.remoteRemoval.requiresReconnect)
            }
        } catch (caught) {
            if (getAccessEpoch() !== epoch) return
            if (caught instanceof ApiError && [403, 404].includes(caught.status))
                onAccessRefused?.()
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }

    return { open, pending, error, requiresReconnect, start, changeOpen, confirm }
}
