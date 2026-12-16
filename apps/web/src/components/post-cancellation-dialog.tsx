import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import type { ComponentProps } from 'react'

import { ChannelAvatar } from '@/components/identity-visuals'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

export interface PostCancellationChannel {
    readonly publicationId: string
    readonly channel: ComponentProps<typeof ChannelAvatar>['channel']
}

/**
 * Confirms "Cancel all" for one post (UX-743): it names how many channels and which ones, because
 * cancelling is final and the person must see exactly what stops.
 */
export function PostCancellationDialog({
    channels,
    error,
    onConfirm,
    onOpenChange,
    open,
    pending,
}: {
    readonly channels: readonly PostCancellationChannel[]
    readonly error?: string | null
    readonly onConfirm: () => Promise<boolean>
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
    readonly pending: boolean
}) {
    useLanguage()
    const count = channels.length

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent data-post-cancel-dialog="true">
                <DialogHeader>
                    <DialogTitle>
                        {m.post_cancel_all_title({ count: formatMessageNumber(count) })}
                    </DialogTitle>
                    <DialogDescription>
                        {m.post_cancel_all_description({ count: formatMessageNumber(count) })}
                    </DialogDescription>
                </DialogHeader>
                <ul className="min-w-0 space-y-2 text-sm" aria-label={m.post_destinations()}>
                    {channels.map(item => (
                        <li key={item.publicationId} className="flex min-w-0 items-center gap-2">
                            <ChannelAvatar channel={item.channel} size="xs" />
                            <span className="truncate">{item.channel.name}</span>
                        </li>
                    ))}
                </ul>
                {error ? (
                    <p role="alert" className="text-sm text-state-failed">
                        {error}
                    </p>
                ) : null}
                <DialogFooter>
                    <Button
                        type="button"
                        variant="ghost"
                        onClick={() => onOpenChange(false)}
                        disabled={pending}>
                        {m.post_cancel_all_keep()}
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        data-post-cancel-confirm="true"
                        onClick={() => {
                            void onConfirm().then(succeeded => {
                                if (succeeded) onOpenChange(false)
                            })
                        }}
                        disabled={pending || count === 0}>
                        {pending
                            ? m.common_loading()
                            : m.post_cancel_all_submit({ count: formatMessageNumber(count) })}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
