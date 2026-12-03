import { Button, buttonVariants } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Link } from '@tanstack/react-router'

import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export function PublicationRemoteRemovalDialog({
    channelId,
    channelLabel,
    confirmDisabled = false,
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
    unpublish = false,
    retraction = false,
}: {
    readonly channelId: string
    readonly channelLabel: string
    readonly confirmDisabled?: boolean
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
    readonly unpublish?: boolean
    readonly retraction?: boolean
}) {
    useLanguage()

    const action = unpublish
        ? m.publication_remote_removal_dev_action()
        : retraction
          ? m.publication_remote_removal_custom_action()
          : m.publication_remote_removal_confirm({ platform: platformName })
    const progress = unpublish
        ? m.publication_remote_removal_dev_pending()
        : retraction
          ? m.publication_remote_removal_custom_pending()
          : m.publication_remote_removal_removing({ platform: platformName })

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-md" data-publication-remote-removal-dialog="true">
                <DialogHeader>
                    <DialogTitle>
                        {unpublish
                            ? m.publication_remote_removal_dev_title()
                            : retraction
                              ? m.publication_remote_removal_custom_title()
                              : m.publication_remote_removal_title({ platform: platformName })}
                    </DialogTitle>
                    <DialogDescription>
                        {unpublish
                            ? m.publication_remote_removal_dev_description({
                                  channel: channelLabel,
                              })
                            : retraction
                              ? m.publication_remote_removal_custom_description({
                                    channel: channelLabel,
                                })
                              : m.publication_remote_removal_description({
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
                        disabled={pending || confirmDisabled}
                        aria-busy={pending}
                        onClick={() => void onConfirm()}>
                        {pending ? progress : action}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
