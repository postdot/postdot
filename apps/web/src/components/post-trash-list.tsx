import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { RestartIcon } from '@solar-icons/react/linear/restart'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useState } from 'react'

import { EmptyState } from '@/components/empty-state'
import { ChannelAvatar } from '@/components/identity-visuals'
import type { Channel, TrashedPost } from '@/lib/api'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

/**
 * The trash (ADR-107): deleted posts with who deleted them and when, until when they are kept,
 * and Restore or Delete forever. A post with a published channel is restored only by someone
 * who may remove it, and deleting forever is for project owners.
 */
export function PostTrashList({
    canPurge,
    canRemovePublished,
    canRestore,
    channels,
    error,
    onPurge,
    onRestore,
    pending,
    posts,
    retentionDays,
    timeZone,
}: {
    readonly canPurge: boolean
    readonly canRemovePublished: boolean
    readonly canRestore: boolean
    readonly channels: readonly Channel[]
    readonly error?: string | null
    readonly onPurge: (postId: string) => Promise<boolean>
    readonly onRestore: (postId: string) => Promise<boolean>
    readonly pending: boolean
    readonly posts: readonly TrashedPost[]
    readonly retentionDays: number
    readonly timeZone: string
}) {
    const { locale } = useLanguage()
    const [postToPurge, setPostToPurge] = useState<TrashedPost | null>(null)

    // No motif in the licensed set means trash: the database search read as
    // "searching the trash" (PUB-21). Empty without invented art.
    if (posts.length === 0)
        return (
            <EmptyState
                title={m.post_trash_empty_title()}
                description={m.post_trash_empty_description({
                    days: formatMessageNumber(retentionDays),
                })}
                className="mt-4"
                data-post-trash-empty="true"
            />
        )

    const purgePublished =
        postToPurge?.publications.filter(item => item.state === 'published') ?? []
    return (
        <>
            <p className="mt-4 text-sm text-muted-foreground">
                {m.post_trash_intro({ days: formatMessageNumber(retentionDays) })}
            </p>
            {error ? (
                <p role="alert" className="mt-2 text-sm text-state-failed">
                    {error}
                </p>
            ) : null}
            <ul
                className="mt-3 space-y-1 rounded-lg border border-border bg-surface-raised p-1"
                data-post-trash-list="true">
                {posts.map(post => {
                    const hasPublished = post.publications.some(item => item.state === 'published')
                    const restorable = canRestore && (!hasPublished || canRemovePublished)
                    return (
                        <li
                            key={post.id}
                            data-post-trash-item={post.id}
                            className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-md px-3 py-2.5 hover:bg-surface-hover">
                            <div className="min-w-0 flex-1 basis-64 space-y-1">
                                <p className="truncate text-sm font-medium">
                                    {post.title || post.sourceExcerpt || m.search_untitled_post()}
                                </p>
                                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                    {post.publications.map(item => (
                                        <ChannelAvatar
                                            key={item.id}
                                            channel={
                                                channels.find(
                                                    channel => channel.id === item.channelId
                                                ) ?? {
                                                    id: item.channelId,
                                                    name: item.channelName,
                                                    profileId: '',
                                                    imageUrl: null,
                                                }
                                            }
                                            size="xs"
                                        />
                                    ))}
                                    <span className="text-xs text-muted-foreground">
                                        {post.deletedBy
                                            ? m.post_trash_deleted_by({
                                                  name: post.deletedBy.displayName,
                                                  date: formatProjectDateTime(
                                                      post.deletedAt,
                                                      timeZone,
                                                      locale
                                                  ),
                                              })
                                            : m.post_trash_deleted_at({
                                                  date: formatProjectDateTime(
                                                      post.deletedAt,
                                                      timeZone,
                                                      locale
                                                  ),
                                              })}
                                        {' · '}
                                        {m.post_trash_purge_at({
                                            date: formatProjectDateTime(
                                                post.purgeAt,
                                                timeZone,
                                                locale
                                            ),
                                        })}
                                    </span>
                                </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                                {restorable ? (
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        data-post-trash-restore={post.id}
                                        disabled={pending}
                                        onClick={() => void onRestore(post.id)}>
                                        <RestartIcon aria-hidden="true" />
                                        {m.post_restore()}
                                    </Button>
                                ) : null}
                                {canPurge ? (
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        className="text-state-failed hover:text-state-failed"
                                        data-post-trash-purge={post.id}
                                        disabled={pending}
                                        onClick={() => setPostToPurge(post)}>
                                        <TrashBinMinimalisticIcon aria-hidden="true" />
                                        {m.post_purge()}
                                    </Button>
                                ) : null}
                            </div>
                        </li>
                    )
                })}
            </ul>
            <Dialog
                open={postToPurge !== null}
                onOpenChange={open => {
                    if (!open && !pending) setPostToPurge(null)
                }}>
                <DialogContent data-post-purge-dialog="true">
                    <DialogHeader>
                        <DialogTitle>{m.post_purge_title()}</DialogTitle>
                        <DialogDescription>{m.post_purge_description()}</DialogDescription>
                    </DialogHeader>
                    {purgePublished.length > 0 ? (
                        <p className="text-sm text-muted-foreground">
                            {m.post_purge_published_stays({
                                count: formatMessageNumber(purgePublished.length),
                            })}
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
                            disabled={pending}
                            onClick={() => setPostToPurge(null)}>
                            {m.common_cancel()}
                        </Button>
                        <Button
                            type="button"
                            variant="destructive"
                            data-post-purge-confirm="true"
                            disabled={pending}
                            onClick={() => {
                                if (postToPurge === null) return
                                void onPurge(postToPurge.id).then(succeeded => {
                                    if (succeeded) setPostToPurge(null)
                                })
                            }}>
                            {pending ? m.common_loading() : m.post_purge_submit()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    )
}
