import { Button } from '@postdot/ui/components/button'

import * as m from '@/paraglide/messages.js'

/**
 * The quiet line under the post text on "All channels" when it is written as a thread with
 * markers. A split belongs to a channel, so it names the channels that can take the thread and
 * opens the split there; when none is left, it removes the markers from the post text. Channel
 * versions that keep their markers after the post text is clean are still named.
 */
export function SharedThreadHint({
    postTextMarked,
    channels,
    disabled,
    onSplit,
    onCleanPostText,
}: {
    /** The post text itself has markers; otherwise only some channel versions do. */
    readonly postTextMarked: boolean
    readonly channels: readonly { readonly id: string; readonly name: string }[]
    readonly disabled: boolean
    readonly onSplit: (publicationId: string) => void
    readonly onCleanPostText: () => void
}) {
    return (
        <div
            data-shared-thread-hint
            className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-3 pt-1 text-xs text-muted-foreground">
            <span>{postTextMarked ? m.thread_split_hint() : m.thread_split_channels_hint()}</span>
            {channels.length > 0 ? (
                channels.map(channel => (
                    <Button
                        key={channel.id}
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-auto min-w-0 max-w-full p-0 text-xs"
                        data-shared-thread-split={channel.id}
                        disabled={disabled}
                        onClick={() => onSplit(channel.id)}>
                        <span className="truncate">
                            {m.thread_split_on_channel({ channel: channel.name })}
                        </span>
                    </Button>
                ))
            ) : (
                <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-xs"
                    data-shared-thread-clean
                    disabled={disabled}
                    onClick={onCleanPostText}>
                    {m.thread_split_clean_post_text()}
                </Button>
            )}
        </div>
    )
}
