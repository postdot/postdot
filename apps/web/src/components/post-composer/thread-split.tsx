import { detectStructuredText, proposeStructuredSplit } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { toast } from '@postdot/ui/components/toast'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useMemo, useState } from 'react'

import { api } from '@/lib/api'
import { projectQueryKeys } from '@/lib/project-realtime'
import { readTargetField, updateTargetField } from '@/lib/target-editor'
import * as m from '@/paraglide/messages.js'

const ThreadSplitDialog = lazy(() => import('./thread-split-dialog'))

/**
 * A small suggestion under a channel's text when it is written as a thread with markers such as
 * `[Post 1/3]` or `[Reply]`. The split shows its result first, applies in one change and can be
 * undone from the confirmation.
 */
export function ThreadSplitSuggestion({
    projectId,
    publicationId,
    target,
    textPath,
    threadPath,
    disabled,
    onTargetChange,
}: {
    readonly projectId: string
    readonly publicationId: string
    readonly target: Readonly<Record<string, unknown>>
    readonly textPath: string
    readonly threadPath: string
    readonly disabled: boolean
    readonly onTargetChange: (target: Record<string, unknown>) => void
}) {
    const text = readTargetField(target, textPath)
    const detection = useMemo(
        () => (typeof text === 'string' ? detectStructuredText(text) : null),
        [text]
    )
    const [open, setOpen] = useState(false)
    const client = useQueryClient()
    const commentKey = [
        ...projectQueryKeys.publicationEditor(projectId, publicationId),
        'first-comment',
    ]
    // The same read as the first comment panel, so the two share one answer.
    const comment = useQuery({
        queryKey: commentKey,
        queryFn: () => api.getPublicationFirstComment(projectId, publicationId),
        enabled: detection?.reply != null,
        staleTime: 0,
        refetchOnWindowFocus: false,
        retry: false,
    })
    if (!detection) return null
    const existing = comment.data?.firstComment ?? null
    const commentOpen =
        comment.data?.canConfigure === true && (existing === null || existing.state === 'cancelled')
    const proposal = proposeStructuredSplit(detection, { thread: true, firstComment: commentOpen })!
    const replyInThread = detection.reply !== null && proposal.firstComment === null

    async function apply() {
        setOpen(false)
        const previous = structuredClone(target) as Record<string, unknown>
        const [first, ...rest] = proposal.messages
        const current = readTargetField(target, threadPath)
        const kept = Array.isArray(current) ? current : []
        const thread = [...rest.map(message => ({ text: message.text })), ...kept]
        onTargetChange(
            updateTargetField(
                updateTargetField(target, textPath, first!.text),
                threadPath,
                thread.length ? thread : undefined
            )
        )
        let saved: { revision: number } | null = null
        if (proposal.firstComment !== null) {
            try {
                const result = await api.savePublicationFirstComment(projectId, publicationId, {
                    text: proposal.firstComment,
                    delaySeconds: 0,
                    expectedRevision: existing?.revision ?? 0,
                })
                saved = result.firstComment
                client.setQueryData(commentKey, result)
            } catch {
                toast.add({ title: m.thread_split_comment_failed(), type: 'error' })
            }
        }
        toast.add({
            title: m.thread_split_done({ count: proposal.messages.length }),
            type: 'success',
            timeout: 10_000,
            actionProps: {
                children: m.common_undo(),
                onClick: () => {
                    onTargetChange(previous)
                    if (saved)
                        void api
                            .cancelPublicationFirstComment(projectId, publicationId, {
                                expectedRevision: saved.revision,
                            })
                            .then(result => client.setQueryData(commentKey, result))
                            .catch(() => client.invalidateQueries({ queryKey: commentKey }))
                },
            },
        })
    }

    return (
        <div
            data-thread-split-suggestion
            className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>{m.thread_split_hint()}</span>
            <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs"
                disabled={disabled}
                onClick={() => setOpen(true)}>
                {m.thread_split_action()}
            </Button>
            {open ? (
                <Suspense fallback={null}>
                    <ThreadSplitDialog
                        proposal={proposal}
                        replyInThread={replyInThread}
                        open={open}
                        onOpenChange={setOpen}
                        onApply={() => void apply()}
                    />
                </Suspense>
            ) : null}
        </div>
    )
}
