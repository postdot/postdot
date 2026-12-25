import { assessPostDeletion as assessPostDeletionStates, postDeletionRefusal } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up'
import type { ComponentProps } from 'react'

import { ChannelAvatar } from '@/components/identity-visuals'
import type { PublicationSummary } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

type DialogChannel = ComponentProps<typeof ChannelAvatar>['channel']

export interface PostDeletionChannel {
    readonly publication: Pick<PublicationSummary, 'id' | 'state' | 'externalUrl'>
    readonly channel: DialogChannel
}

/** What deleting a post would do, read from all of its channels (ADR-107). */
export function assessPostDeletion(channels: readonly PostDeletionChannel[]) {
    const assessed = assessPostDeletionStates(
        channels.map(item => ({ state: item.publication.state, item }))
    )
    return {
        sending: assessed.sending.map(entry => entry.item),
        needsAnswer: assessed.needsAnswer.map(entry => entry.item),
        scheduled: assessed.scheduled.map(entry => entry.item),
        published: assessed.published.map(entry => entry.item),
    }
}

/**
 * Confirms "Delete post" (ADR-107). It names the scheduled channels the deletion cancels and the
 * published channels Postdot forgets, and says plainly that a published post stays on the
 * platform. It refuses, without a way round, while a channel is being sent or waits for an
 * answer, and when the person may not remove published posts.
 */
export function PostDeletionDialog({
    canRemovePublished,
    channels,
    complete = true,
    error,
    onConfirm,
    onOpenChange,
    open,
    pending,
    retentionDays,
}: {
    readonly canRemovePublished: boolean
    readonly channels: readonly PostDeletionChannel[]
    /** False while the post's channels load; the confirmation waits for all of them. */
    readonly complete?: boolean
    readonly error?: string | null
    readonly onConfirm: (
        publishedPublicationIds: readonly string[],
        scheduledPublicationIds: readonly string[]
    ) => Promise<boolean>
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
    readonly pending: boolean
    readonly retentionDays?: number
}) {
    useLanguage()
    const { needsAnswer, published, scheduled, sending } = assessPostDeletion(channels)
    const refusalKind = postDeletionRefusal(
        {
            sending: sending.map(item => ({ state: item.publication.state })),
            needsAnswer: needsAnswer.map(item => ({ state: item.publication.state })),
            scheduled: scheduled.map(item => ({ state: item.publication.state })),
            published: published.map(item => ({ state: item.publication.state })),
        },
        canRemovePublished
    )
    const refusal =
        refusalKind === 'sending'
            ? m.post_delete_refused_sending()
            : refusalKind === 'needs_answer'
              ? m.post_delete_refused_needs_answer()
              : refusalKind === 'published_forbidden'
                ? m.post_delete_refused_published()
                : null

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent data-post-delete-dialog="true">
                <DialogHeader>
                    <DialogTitle>{m.post_delete_title()}</DialogTitle>
                    <DialogDescription>
                        {retentionDays === undefined
                            ? m.post_delete_description_default()
                            : m.post_delete_description({
                                  days: retentionDays,
                              })}
                    </DialogDescription>
                </DialogHeader>
                {complete && refusal === null && scheduled.length > 0 ? (
                    <ChannelGroup
                        label={m.post_delete_scheduled_label({
                            count: scheduled.length,
                        })}
                        items={scheduled}
                    />
                ) : null}
                {complete && published.length > 0 ? (
                    <div className="space-y-2" data-post-delete-published="true">
                        <ChannelGroup
                            label={m.post_delete_published_label({
                                count: published.length,
                            })}
                            items={published}
                            showLinks
                        />
                        <p className="text-sm text-muted-foreground">
                            {m.post_delete_published_stays()}
                        </p>
                    </div>
                ) : null}
                {complete && refusal !== null ? (
                    <p role="alert" className="text-sm text-state-failed">
                        {refusal}
                    </p>
                ) : null}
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
                        {m.common_cancel()}
                    </Button>
                    {refusal === null ? (
                        <Button
                            type="button"
                            variant="destructive"
                            data-post-delete-confirm="true"
                            onClick={() => {
                                void onConfirm(
                                    published.map(item => item.publication.id),
                                    scheduled.map(item => item.publication.id)
                                ).then(succeeded => {
                                    if (succeeded) onOpenChange(false)
                                })
                            }}
                            disabled={pending || !complete}
                            aria-busy={pending}>
                            {m.post_delete_submit()}
                        </Button>
                    ) : null}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

function ChannelGroup({
    items,
    label,
    showLinks = false,
}: {
    readonly items: readonly PostDeletionChannel[]
    readonly label: string
    readonly showLinks?: boolean
}) {
    return (
        <div className="min-w-0 space-y-2">
            <p className="text-sm font-medium">{label}</p>
            <ul className="min-w-0 space-y-2 text-sm" aria-label={label}>
                {items.map(item => (
                    <li key={item.publication.id} className="flex min-w-0 items-center gap-2">
                        <ChannelAvatar channel={item.channel} size="xs" />
                        <span className="min-w-0 flex-1 truncate">{item.channel.name}</span>
                        {showLinks && item.publication.externalUrl ? (
                            <a
                                className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
                                href={item.publication.externalUrl}
                                rel="noreferrer"
                                target="_blank">
                                {m.post_delete_view_on_platform()}
                                <ArrowRightUpIcon aria-hidden="true" className="size-3.5" />
                            </a>
                        ) : null}
                    </li>
                ))}
            </ul>
        </div>
    )
}
