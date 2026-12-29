import {
    detectStructuredText,
    proposeStructuredSplit,
    type StructuredTextQuote,
} from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { toast } from '@postdot/ui/components/toast'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'

import { api } from '@/lib/api'
import { formatMessageNumber } from '@/lib/message-number'
import { projectQueryKeys } from '@/lib/project-realtime'
import { publicationFirstCommentOrNull } from '@/lib/publication-first-comment'
import { readTargetField, updateTargetField } from '@/lib/target-editor'
import * as m from '@/paraglide/messages.js'

import { forgetPendingQuotes, keepPendingQuotes } from './post-pending-quotes'

const ThreadSplitDialog = lazy(() => import('./thread-split-dialog'))

/** The post text's own markers, which a split can remove too. */
export interface PostTextCleanup {
    /** Quotes in the post text: the post keeps them before they leave the text. */
    readonly quotes: readonly StructuredTextQuote[]
    /** Other channels written as a thread follow the post text: they keep their text. */
    readonly keepsOthers: boolean
    /**
     * Removes the markers from the post text, so channels that follow it and channels added later
     * do not inherit them. Returns its undo.
     */
    readonly clean: () => () => void
}

/** What the post page lets a split do beyond its channel. */
export interface ThreadSplitPost {
    readonly postId: string
    /** Absent when the post text has no markers. */
    readonly postText?: PostTextCleanup
}

/**
 * A small suggestion under a channel's text when it is written as a thread with markers such as
 * `[Post 1/3]` or `[Reply]`. The split shows its result first, applies in one change and can be
 * undone from the confirmation. A quote meant for another account stays on the post as a pending
 * quote, so nothing written is lost once the undo is gone.
 */
export function ThreadSplitSuggestion({
    projectId,
    publicationId,
    post,
    target,
    textPath,
    threadPath,
    disabled,
    openRequested = false,
    onOpenRequestHandled,
    onTargetChange,
}: {
    readonly projectId: string
    readonly publicationId: string
    readonly post: ThreadSplitPost
    readonly target: Readonly<Record<string, unknown>>
    readonly textPath: string
    readonly threadPath: string
    readonly disabled: boolean
    /** Opens the preview at once, when the split was chosen from "All channels". */
    readonly openRequested?: boolean
    readonly onOpenRequestHandled?: () => void
    readonly onTargetChange: (target: Record<string, unknown>) => void
}) {
    const text = readTargetField(target, textPath)
    const detection = useMemo(
        () => (typeof text === 'string' ? detectStructuredText(text) : null),
        [text]
    )
    const [open, setOpen] = useState(false)
    const [cleanPostText, setCleanPostText] = useState(true)
    const [keeping, setKeeping] = useState(false)
    const client = useQueryClient()
    const commentKey = [
        ...projectQueryKeys.publicationEditor(projectId, publicationId),
        'first-comment',
    ]
    // The same read as the first comment panel, so the two share one answer.
    // No first comment capability answers 404: that resolves to no comment,
    // never an error state that looks like revoked access.
    const comment = useQuery({
        queryKey: commentKey,
        queryFn: () =>
            publicationFirstCommentOrNull(() =>
                api.getPublicationFirstComment(projectId, publicationId)
            ),
        enabled: detection?.reply != null,
        staleTime: 0,
        refetchOnWindowFocus: false,
        retry: false,
    })
    useEffect(() => {
        if (!openRequested) return
        if (detection && !disabled) setOpen(true)
        onOpenRequestHandled?.()
    }, [openRequested])
    if (!detection) return null
    const existing = comment.data?.firstComment ?? null
    const commentOpen =
        comment.data?.canConfigure === true && (existing === null || existing.state === 'cancelled')
    const proposal = proposeStructuredSplit(detection, { thread: true, firstComment: commentOpen })!
    const replyInThread = detection.reply !== null && proposal.firstComment === null

    async function apply() {
        // The quote leaves the text only once the post keeps it. The dialog stays open meanwhile,
        // so nothing is typed into the text this split is about to replace.
        const postText = cleanPostText ? post.postText : undefined
        const quotes = [...proposal.separatePosts, ...(postText?.quotes ?? [])]
        let keptQuotes: string[] = []
        if (quotes.length > 0) {
            setKeeping(true)
            try {
                keptQuotes = await keepPendingQuotes(client, projectId, post.postId, quotes)
            } catch {
                toast.add({ title: m.thread_split_quote_failed(), type: 'error' })
                return
            } finally {
                setKeeping(false)
            }
        }
        // Keep the reply in the original text until the server has accepted it.
        let saved: { revision: number } | null = null
        if (proposal.firstComment !== null) {
            setKeeping(true)
            try {
                const result = await api.savePublicationFirstComment(projectId, publicationId, {
                    text: proposal.firstComment,
                    delaySeconds: 0,
                    expectedRevision: existing?.revision ?? 0,
                })
                saved = result.firstComment
                client.setQueryData(commentKey, result)
            } catch {
                if (keptQuotes.length > 0)
                    forgetPendingQuotes(client, projectId, post.postId, keptQuotes)
                setOpen(false)
                toast.add({ title: m.first_comment_save_failed(), type: 'error' })
                return
            } finally {
                setKeeping(false)
            }
        }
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
        const restorePostText = postText?.clean() ?? null
        toast.add({
            title: m.thread_split_done({ count: formatMessageNumber(proposal.messages.length) }),
            description: keptQuotes.length > 0 ? m.thread_split_quote_kept() : undefined,
            type: 'success',
            timeout: 10_000,
            actionProps: {
                children: m.common_undo(),
                onClick: () => {
                    onTargetChange(previous)
                    restorePostText?.()
                    if (keptQuotes.length > 0)
                        forgetPendingQuotes(client, projectId, post.postId, keptQuotes)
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
                        cleanPostText={
                            post.postText
                                ? {
                                      keepsOthers: post.postText.keepsOthers,
                                      checked: cleanPostText,
                                      onCheckedChange: setCleanPostText,
                                  }
                                : undefined
                        }
                        open={open}
                        applying={keeping}
                        onOpenChange={next => {
                            if (!keeping) setOpen(next)
                        }}
                        onApply={() => void apply()}
                    />
                </Suspense>
            ) : null}
        </div>
    )
}
