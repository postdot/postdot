import { MAX_THREAD_MESSAGES } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { toast } from '@postdot/ui/components/toast'
import { useMemo } from 'react'

import { formatMessageNumber } from '@/lib/message-number'
import { readTargetField, updateTargetField } from '@/lib/target-editor'
import * as m from '@/paraglide/messages.js'
import { providerField } from '@/providers/registry'

/**
 * A text longer than one message on a channel that publishes threads. The channel's own
 * counting decides whether the text fits and where it may be cut, so the offer appears only
 * when the split would actually publish: never silently, and never as a guess.
 *
 * The split replaces the text and appends ordinary replies, which the person then edits like
 * any other message of the thread, and the confirmation undoes the whole change at once.
 */
export function ThreadOverflowSplit({
    target,
    textPath,
    threadPath,
    threadKind,
    disabled,
    onTargetChange,
}: {
    readonly target: Readonly<Record<string, unknown>>
    /** The field the first message is written in. */
    readonly textPath: string
    /** The replies, which take the rest of the split. */
    readonly threadPath: string
    /** The thread field's kind: the provider it belongs to owns the limit and the counting. */
    readonly threadKind: string
    readonly disabled: boolean
    readonly onTargetChange: (target: Record<string, unknown>) => void
}) {
    const text = readTargetField(target, textPath)
    // The platform's own split: null while the text fits, and null when it cannot be cut
    // honestly (one word longer than a message), so no offer is made in either case.
    const parts = useMemo(
        () =>
            typeof text === 'string' && text.trim() !== ''
                ? (providerField(threadKind)?.splitText?.(text) ?? null)
                : null,
        [text, threadKind]
    )
    const kept = readTargetField(target, threadPath)
    const keptCount = Array.isArray(kept) ? kept.length : 0
    if (parts === null) return null
    // Postdot's own envelope, not the platform's: the replies this split adds must still fit.
    const overflow = keptCount + parts.length - 1 > MAX_THREAD_MESSAGES - 1

    function apply() {
        if (parts === null) return
        const previous = structuredClone(target) as Record<string, unknown>
        const [first, ...rest] = parts
        const thread = [
            ...rest.map(message => ({ text: message })),
            ...(Array.isArray(kept) ? kept : []),
        ]
        onTargetChange(
            updateTargetField(
                updateTargetField(target, textPath, first),
                threadPath,
                thread.length > 0 ? thread : undefined
            )
        )
        toast.add({
            title: m.thread_overflow_done({
                count: formatMessageNumber(parts.length),
            }),
            description: m.thread_overflow_done_help(),
            type: 'success',
            timeout: 10_000,
            actionProps: {
                children: m.common_undo(),
                onClick: () => onTargetChange(previous),
            },
        })
    }

    return (
        <div
            data-thread-overflow-split
            className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>{overflow ? m.thread_overflow_limit() : m.thread_overflow_hint()}</span>
            <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs"
                disabled={disabled || overflow}
                onClick={apply}>
                {m.thread_overflow_action()}
            </Button>
        </div>
    )
}
