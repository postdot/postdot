import { foldSearchText } from '@postdot/core/settings-search'
import { Avatar, AvatarFallback } from '@postdot/ui/components/avatar'
import { Button } from '@postdot/ui/components/button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useRef, useState } from 'react'

import { ActionTooltip } from '@/components/action-tooltip'
import { actedByLabel } from '@/components/agent-autonomy-choice'
import { ListErrorNote } from '@/components/query-error-state'
import { api, type PostComment } from '@/lib/api'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/**
 * The team thread on a post: a quiet running list under the composer, not a
 * card wall. Whole-post comments and the comments on one channel version
 * share the thread; the scope picker on the composer decides where a new
 * comment belongs, defaulting to the version being edited. External
 * reviewers' comments sit in the same thread, marked as external.
 *
 * Mentions are inserted as @Name text and sent as member ids; the server
 * keeps only editors and owners, who are the members the picker offers.
 */

export interface PostCommentVersion {
    readonly id: string
    readonly label: string
}

interface PostCommentThreadProps {
    readonly projectId: string
    readonly postId: string
    readonly versions: readonly PostCommentVersion[]
    /** The channel version open in the editor, when the reader is on one. */
    readonly activeVersionId?: string | null
    readonly timeZone: string
}

interface MentionCandidate {
    readonly userId: string
    readonly name: string
}

function mentionedIds(body: string, known: ReadonlyMap<string, string>): string[] {
    const ids: string[] = []
    for (const [name, userId] of known) {
        if (body.includes(`@${name}`) && !ids.includes(userId)) ids.push(userId)
    }
    return ids
}

/** The @query fragment right before the caret, for the mention picker. */
function activeMentionQuery(body: string, caret: number | null): string | null {
    if (caret === null) return null
    const before = body.slice(0, caret)
    const at = before.lastIndexOf('@')
    if (at < 0) return null
    const fragment = before.slice(at + 1)
    if (fragment.includes('\n') || fragment.includes(' ')) return null
    return fragment
}

export function PostCommentThread({
    projectId,
    postId,
    versions,
    activeVersionId,
    timeZone,
}: PostCommentThreadProps) {
    const { locale } = useLanguage()
    const queryClient = useQueryClient()
    const queryKey = ['post-comments', projectId, postId] as const

    const commentsQuery = useQuery({
        queryKey,
        queryFn: () => api.listPostComments(projectId, postId),
    })
    const membershipQuery = useQuery({
        queryKey: ['post-comment-membership', projectId],
        queryFn: () => api.getProjectMembership(projectId),
    })
    const membership = membershipQuery.data?.membership
    const currentUserId = membership?.userId
    const canWrite = membership?.role === 'owner' || membership?.role === 'editor'
    const membersQuery = useQuery({
        queryKey: ['post-comment-members', projectId],
        enabled: canWrite,
        queryFn: () => api.listProjectMembers(projectId),
    })
    const candidates = useMemo<readonly MentionCandidate[]>(
        () =>
            (membersQuery.data?.members ?? [])
                .filter(member => member.role === 'owner' || member.role === 'editor')
                .filter(member => member.userId !== currentUserId)
                .map(member => ({ userId: member.userId, name: member.name })),
        [membersQuery.data, currentUserId]
    )

    const refresh = () => void queryClient.invalidateQueries({ queryKey })
    const invalidateOnSuccess = {
        onSuccess: refresh,
    }
    const createComment = useMutation({
        mutationFn: (input: {
            body: string
            publicationId?: string | null
            mentionUserIds?: string[]
        }) => api.createPostComment(projectId, postId, input),
        ...invalidateOnSuccess,
    })
    const updateComment = useMutation({
        mutationFn: (input: { commentId: string; body: string; mentionUserIds?: string[] }) =>
            api.updatePostComment(projectId, postId, input.commentId, {
                body: input.body,
                mentionUserIds: input.mentionUserIds,
            }),
        ...invalidateOnSuccess,
    })
    const deleteComment = useMutation({
        mutationFn: (commentId: string) => api.deletePostComment(projectId, postId, commentId),
        ...invalidateOnSuccess,
    })
    const resolveComment = useMutation({
        mutationFn: (input: { commentId: string; resolved: boolean }) =>
            api.setPostCommentResolved(projectId, postId, input.commentId, input.resolved),
        ...invalidateOnSuccess,
    })

    const versionLabels = useMemo(
        () => new Map(versions.map(version => [version.id, version.label])),
        [versions]
    )

    const [draft, setDraft] = useState('')
    const [scopeOverride, setScopeOverride] = useState<string | null>(null)
    const scope = scopeOverride ?? activeVersionId ?? 'post'
    const [knownMentions, setKnownMentions] = useState<ReadonlyMap<string, string>>(new Map())
    const [mentionQuery, setMentionQuery] = useState<string | null>(null)
    const draftRef = useRef<HTMLTextAreaElement | null>(null)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editDraft, setEditDraft] = useState('')

    // A solo project has no team machinery: the thread appears only once
    // there is something to read, such as an external reviewer's comment.
    const teamProject = (membersQuery.data?.members.length ?? 0) > 1

    const comments = commentsQuery.data?.comments ?? []
    if (commentsQuery.isPending) return null
    if (!teamProject && comments.length === 0) return null

    function recordMention(candidate: MentionCandidate) {
        setKnownMentions(previous => new Map(previous).set(candidate.name, candidate.userId))
    }

    function insertMention(candidate: MentionCandidate) {
        const textarea = draftRef.current
        const caret = textarea?.selectionStart ?? draft.length
        const query = activeMentionQuery(draft, caret)
        let next: string
        let nextCaret: number
        if (query !== null && caret !== null) {
            const before = draft.slice(0, caret - query.length - 1)
            const after = draft.slice(caret)
            next = `${before}@${candidate.name} ${after}`
            nextCaret = before.length + candidate.name.length + 2
        } else {
            const separator = draft === '' || draft.endsWith('\n') ? '' : ' '
            next = `${draft}${separator}@${candidate.name} `
            nextCaret = next.length
        }
        recordMention(candidate)
        setDraft(next)
        setMentionQuery(null)
        requestAnimationFrame(() => {
            const element = draftRef.current
            if (element === null) return
            element.focus()
            element.setSelectionRange(nextCaret, nextCaret)
        })
    }

    const pickerCandidates =
        mentionQuery === null
            ? []
            : candidates.filter(candidate =>
                  foldSearchText(candidate.name.toLocaleLowerCase(locale)).startsWith(
                      foldSearchText(mentionQuery.toLocaleLowerCase(locale))
                  )
              )

    function submitDraft() {
        const body = draft.trim()
        if (body === '') return
        createComment.mutate(
            {
                body,
                publicationId: scope === 'post' ? null : scope,
                mentionUserIds: mentionedIds(body, knownMentions),
            },
            {
                onSuccess: () => {
                    setDraft('')
                    setKnownMentions(new Map())
                },
            }
        )
    }

    const mutationError =
        createComment.error ?? updateComment.error ?? deleteComment.error ?? resolveComment.error

    return (
        <section aria-label={m.post_comment_thread_title()} className="mt-6">
            <h2 className="text-base font-semibold">{m.post_comment_thread_title()}</h2>
            {commentsQuery.data === undefined ? (
                <ListErrorNote className="mt-2" onRetry={() => void commentsQuery.refetch()} />
            ) : comments.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">{m.post_comment_empty()}</p>
            ) : (
                <ul className="mt-3 space-y-4">
                    {comments.map(comment => (
                        <CommentRow
                            key={comment.id}
                            comment={comment}
                            channelLabel={
                                comment.publicationId === null
                                    ? null
                                    : (versionLabels.get(comment.publicationId) ??
                                      comment.publicationId)
                            }
                            own={
                                currentUserId !== undefined &&
                                comment.authorUserId === currentUserId
                            }
                            canWrite={canWrite}
                            editing={editingId === comment.id}
                            editDraft={editDraft}
                            onEditDraftChange={setEditDraft}
                            onStartEdit={() => {
                                setEditingId(comment.id)
                                setEditDraft(comment.body)
                            }}
                            onCancelEdit={() => setEditingId(null)}
                            onSaveEdit={() =>
                                updateComment.mutate(
                                    {
                                        commentId: comment.id,
                                        body: editDraft.trim(),
                                        mentionUserIds: comment.mentionUserIds,
                                    },
                                    { onSuccess: () => setEditingId(null) }
                                )
                            }
                            onDelete={() => deleteComment.mutate(comment.id)}
                            onToggleResolved={() =>
                                resolveComment.mutate({
                                    commentId: comment.id,
                                    resolved: comment.resolvedAt === null,
                                })
                            }
                            timeZone={timeZone}
                            locale={locale}
                        />
                    ))}
                </ul>
            )}

            {canWrite ? (
                <div className="mt-4">
                    <label htmlFor="post-comment-draft" className="text-sm font-medium">
                        {m.post_comment_your_label()}
                    </label>
                    <textarea
                        id="post-comment-draft"
                        ref={draftRef}
                        dir="auto"
                        rows={3}
                        value={draft}
                        onChange={event => {
                            setDraft(event.target.value)
                            setMentionQuery(
                                activeMentionQuery(event.target.value, event.target.selectionStart)
                            )
                        }}
                        onClick={event =>
                            setMentionQuery(
                                activeMentionQuery(draft, event.currentTarget.selectionStart)
                            )
                        }
                        className="mt-1.5 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                    {pickerCandidates.length > 0 ? (
                        <ul className="mt-1 max-w-xs rounded-md border bg-popover p-1 shadow-sm">
                            {pickerCandidates.map(candidate => (
                                <li key={candidate.userId}>
                                    <button
                                        type="button"
                                        className="w-full rounded px-2 py-1.5 text-start text-sm hover:bg-accent"
                                        onClick={() => insertMention(candidate)}>
                                        <span dir="auto">{candidate.name}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    ) : null}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Select value={scope} onValueChange={value => setScopeOverride(value)}>
                            <SelectTrigger
                                aria-label={m.post_comment_scope_post()}
                                className="w-44"
                                size="sm">
                                <SelectValue>
                                    {(value: string | null) =>
                                        value === null || value === 'post'
                                            ? m.post_comment_scope_post()
                                            : (versionLabels.get(value) ?? value)
                                    }
                                </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="post">{m.post_comment_scope_post()}</SelectItem>
                                {versions.map(version => (
                                    <SelectItem key={version.id} value={version.id}>
                                        {version.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        {teamProject ? (
                            <ActionTooltip label={m.post_comment_mention_action()}>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="icon"
                                    aria-label={m.post_comment_mention_action()}
                                    onClick={() => {
                                        setMentionQuery('')
                                        draftRef.current?.focus()
                                    }}>
                                    <span aria-hidden="true" className="text-sm font-semibold">
                                        @
                                    </span>
                                </Button>
                            </ActionTooltip>
                        ) : null}
                        <button
                            type="button"
                            className="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground disabled:opacity-50"
                            disabled={draft.trim() === '' || createComment.isPending}
                            onClick={submitDraft}>
                            {m.post_comment_submit()}
                        </button>
                    </div>
                </div>
            ) : null}
            {mutationError !== null ? (
                <p role="alert" className="mt-2 text-sm text-destructive-foreground">
                    {mutationError instanceof Error ? mutationError.message : String(mutationError)}
                </p>
            ) : null}
        </section>
    )
}

function CommentRow({
    comment,
    channelLabel,
    own,
    canWrite,
    editing,
    editDraft,
    onEditDraftChange,
    onStartEdit,
    onCancelEdit,
    onSaveEdit,
    onDelete,
    onToggleResolved,
    timeZone,
    locale,
}: {
    readonly comment: PostComment
    readonly channelLabel: string | null
    readonly own: boolean
    readonly canWrite: boolean
    readonly editing: boolean
    readonly editDraft: string
    readonly onEditDraftChange: (value: string) => void
    readonly onStartEdit: () => void
    readonly onCancelEdit: () => void
    readonly onSaveEdit: () => void
    readonly onDelete: () => void
    readonly onToggleResolved: () => void
    readonly timeZone: string
    readonly locale: string
}) {
    const resolved = comment.resolvedAt !== null
    const controlClass =
        'text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline'
    const initials =
        comment.authorName
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map(part => Array.from(part)[0] ?? '')
            .join('') || '?'
    return (
        <li className="group flex gap-2.5">
            <Avatar aria-hidden="true" className="mt-0.5" size="sm">
                <AvatarFallback>{initials}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-sm font-semibold" dir="auto">
                        {actedByLabel(comment.authorName, comment.authorVia)}
                    </span>
                    {comment.authorKind === 'external' ? (
                        <span className="text-xs text-muted-foreground">
                            {m.post_comment_external_label()}
                        </span>
                    ) : null}
                    {channelLabel !== null ? (
                        <span className="text-xs text-muted-foreground" dir="auto">
                            {channelLabel}
                        </span>
                    ) : null}
                    {resolved ? (
                        <span className="text-xs text-muted-foreground">
                            {m.post_comment_resolved_label()}
                        </span>
                    ) : null}
                    <time
                        className="text-xs text-muted-foreground"
                        dateTime={new Date(comment.createdAt).toISOString()}>
                        {formatProjectDateTime(comment.createdAt, timeZone, locale)}
                    </time>
                </div>
                {editing ? (
                    <div className="mt-1.5">
                        <textarea
                            aria-label={m.post_comment_your_label()}
                            dir="auto"
                            rows={3}
                            value={editDraft}
                            onChange={event => onEditDraftChange(event.target.value)}
                            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                        />
                        <div className="mt-1.5 flex gap-2">
                            <button
                                type="button"
                                className="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground disabled:opacity-50"
                                disabled={editDraft.trim() === ''}
                                onClick={onSaveEdit}>
                                {m.post_comment_save_action()}
                            </button>
                            <button type="button" className={controlClass} onClick={onCancelEdit}>
                                {m.common_cancel()}
                            </button>
                        </div>
                    </div>
                ) : (
                    <>
                        <p
                            dir="auto"
                            className={`mt-1 text-sm whitespace-pre-wrap ${resolved ? 'text-muted-foreground' : ''}`}>
                            {comment.body}
                        </p>
                        {canWrite ? (
                            <div className="mt-1 flex gap-3 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100">
                                {own ? (
                                    <>
                                        <button
                                            type="button"
                                            className={controlClass}
                                            onClick={onStartEdit}>
                                            {m.post_comment_edit_action()}
                                        </button>
                                        <button
                                            type="button"
                                            className={controlClass}
                                            onClick={onDelete}>
                                            {m.post_comment_delete_action()}
                                        </button>
                                    </>
                                ) : null}
                                <button
                                    type="button"
                                    className={controlClass}
                                    onClick={onToggleResolved}>
                                    {resolved
                                        ? m.post_comment_reopen_action()
                                        : m.post_comment_resolve_action()}
                                </button>
                            </div>
                        ) : null}
                    </>
                )}
            </div>
        </li>
    )
}
