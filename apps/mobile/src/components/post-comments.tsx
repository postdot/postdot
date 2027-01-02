import type { PostComment } from '@postdot/client'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native'

import { actedBy } from '../lib/activity'
import {
    createPostComment,
    deletePostComment,
    getProjectMembership,
    isUnanswered,
    listPostComments,
    listProjectMembers,
    setPostCommentResolved,
    updatePostComment,
} from '../lib/api'
import { askBefore } from '../lib/ask'
import { formatScheduledDateTime } from '../lib/dates'
import { newIdeaRequestId } from '../lib/idea-outbox'
import { commentThreadState } from '../lib/publication-detail'
import { queryKeys } from '../lib/query-cache'
import { refusalWord } from '../lib/refusals'
import { useApp } from '../lib/state'
import type { StudioMessageKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { ChannelAvatar } from './brand/ChannelAvatar'
import { SolarIcon } from './Icon'
import { LoadError } from './LoadError'
import { ActionButton } from './primitives/ActionButton'
import { Menu } from './primitives/Menu'
import type { MenuItem } from './primitives/menu-types'

/** Who is on the project, and whether this person may write in the thread. */
function useThread(postId: string) {
    const { client, projectId } = useApp()
    const off = client === null || projectId === null
    const comments = useCachedQuery(
        off ? null : queryKeys.postComments(projectId, postId),
        signal => listPostComments(client!, projectId!, postId, signal)
    )
    const membership = useCachedQuery(off ? null : queryKeys.projectMembership(projectId), signal =>
        getProjectMembership(client!, projectId!, signal)
    ).data
    const members = useCachedQuery(off ? null : `project-members:${projectId}`, signal =>
        listProjectMembers(client!, projectId!, signal)
    ).data
    const thread = commentThreadState(members?.length ?? 0, comments)
    return {
        comments,
        thread,
        membership,
        canWrite: membership?.role === 'owner' || membership?.role === 'editor',
        // Alone on a project, the thread shows only once there is something to read,
        // such as a comment of an outside reviewer.
        shown: (members?.length ?? 0) > 1 || thread === 'comments',
    }
}

/** Where a comment is written, always at hand under the post. */
export function PostCommentField({
    postId,
    publicationId,
    onUnsent,
    onSent,
}: {
    readonly postId: string
    readonly publicationId: string
    readonly onUnsent: (unsent: boolean) => void
    readonly onSent: () => void
}) {
    const { say, t, theme, client, projectId, locale } = useApp()
    const { comments, canWrite, shown } = useThread(postId)
    const [draft, setDraft] = useState('')
    const [state, setState] = useState<'idle' | 'busy'>('idle')
    const [refusal, setRefusal] = useState<StudioMessageKey | null>(null)
    const pendingRequestIdRef = useRef<string | null>(null)
    const written = draft.trim() !== ''
    useEffect(() => onUnsent(written), [written, onUnsent])
    if (!canWrite || !shown) return null

    async function send() {
        if (client === null || projectId === null || !written || state === 'busy') return
        setState('busy')
        setRefusal(null)
        const requestId = (pendingRequestIdRef.current ??= newIdeaRequestId())
        try {
            await createPostComment(
                client,
                projectId,
                postId,
                publicationId,
                draft.trim(),
                requestId
            )
            pendingRequestIdRef.current = null
            setDraft('')
            await comments.refresh()
            onSent()
        } catch (caught) {
            // Keep the request id when the answer was lost so retrying sends the same key;
            // a definite server refusal retires it.
            if (!isUnanswered(caught)) pendingRequestIdRef.current = null
            setRefusal(refusalWord(caught))
        } finally {
            setState('idle')
        }
    }

    return (
        <View style={{ gap: 6 }}>
            {refusal !== null ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.danger, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                    {say(refusal)}
                </Text>
            ) : null}
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'flex-end',
                    borderRadius: RADIUS,
                    backgroundColor: theme.background,
                }}>
                <TextInput
                    accessibilityLabel={t('post_comment_your_label')}
                    value={draft}
                    onChangeText={nextDraft => {
                        setDraft(nextDraft)
                        pendingRequestIdRef.current = null
                    }}
                    editable={state !== 'busy'}
                    multiline
                    autoCapitalize="sentences"
                    placeholder={t('post_comment_submit')}
                    placeholderTextColor={theme.muted}
                    style={{
                        flex: 1,
                        minHeight: 44,
                        maxHeight: 132,
                        paddingHorizontal: 12,
                        paddingVertical: 11,
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 15,
                        ...contentTextStyle(written ? draft : t('post_comment_submit')),
                    }}
                />
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('post_comment_submit')}
                    accessibilityState={{ disabled: !written, busy: state === 'busy' }}
                    disabled={!written || state === 'busy'}
                    onPress={() => void send()}
                    style={{
                        width: 44,
                        height: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                    }}>
                    {state === 'busy' ? (
                        <ActivityIndicator color={theme.ink} size="small" />
                    ) : (
                        <SolarIcon
                            name="arrowUp"
                            color={written ? theme.ink : theme.muted}
                            size={22}
                        />
                    )}
                </Pressable>
            </View>
        </View>
    )
}

/**
 * The team thread on the page of a post: the same conversation the
 * Studio post page shows, scoped to this channel version for new comments.
 * Mentions stay a Studio affordance; the phone adds, edits, deletes and
 * resolves comments. Writes gate on the editor role the server enforces.
 */
export function PostComments({ postId }: { readonly postId: string }) {
    const { say, t, theme, client, projectId, locale, projectTimeZone } = useApp()
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editDraft, setEditDraft] = useState('')
    const [busy, setBusy] = useState(false)
    const [failed, setFailed] = useState<StudioMessageKey | null>(null)

    const { comments: commentsQuery, membership, canWrite, thread } = useThread(postId)
    const currentUserId = membership?.userId
    const comments = commentsQuery.data ?? []
    if (thread === 'hidden') return null

    async function run(write: () => Promise<unknown>, after?: () => void) {
        if (client === null || projectId === null || busy) return
        setBusy(true)
        setFailed(null)
        try {
            await write()
            after?.()
            await commentsQuery.refresh()
        } catch (caught) {
            setFailed(refusalWord(caught))
        } finally {
            setBusy(false)
        }
    }

    return (
        <View>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(600, locale),
                    fontSize: 16,
                }}>
                {t('post_comment_thread_title')}
            </Text>
            {thread === 'retry' ? (
                <LoadError query={commentsQuery} />
            ) : thread === 'empty' ? (
                <Text style={{ color: theme.muted, fontSize: 14, marginTop: 8 }}>
                    {t('post_comment_empty')}
                </Text>
            ) : (
                <View style={{ marginTop: 10, gap: 14 }}>
                    {comments.map(comment => (
                        <CommentItem
                            key={comment.id}
                            comment={comment}
                            own={
                                currentUserId !== undefined &&
                                comment.authorUserId === currentUserId
                            }
                            canWrite={canWrite}
                            busy={busy}
                            editing={editingId === comment.id}
                            editDraft={editDraft}
                            onEditDraftChange={setEditDraft}
                            timeZone={projectTimeZone}
                            onStartEdit={() => {
                                setEditingId(comment.id)
                                setEditDraft(comment.body)
                            }}
                            onCancelEdit={() => setEditingId(null)}
                            onSaveEdit={() => {
                                if (client === null || projectId === null) return
                                void run(
                                    () =>
                                        updatePostComment(
                                            client,
                                            projectId,
                                            postId,
                                            comment.id,
                                            editDraft.trim(),
                                            comment.mentionUserIds
                                        ),
                                    () => setEditingId(null)
                                )
                            }}
                            onDelete={() =>
                                askBefore(
                                    {
                                        title: t('post_comment_delete_action'),
                                        detail: comment.body,
                                        yes: t('post_comment_delete_action'),
                                        no: t('common_cancel'),
                                    },
                                    () =>
                                        void run(() =>
                                            deletePostComment(
                                                client!,
                                                projectId!,
                                                postId,
                                                comment.id
                                            )
                                        )
                                )
                            }
                            onToggleResolved={() => {
                                if (client === null || projectId === null) return
                                void run(() =>
                                    setPostCommentResolved(
                                        client,
                                        projectId,
                                        postId,
                                        comment.id,
                                        comment.resolvedAt === null
                                    )
                                )
                            }}
                        />
                    ))}
                </View>
            )}
            {failed !== null ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.danger, marginTop: 10 }}>
                    {say(failed)}
                </Text>
            ) : null}
        </View>
    )
}

function CommentItem({
    comment,
    own,
    canWrite,
    busy,
    editing,
    editDraft,
    onEditDraftChange,
    timeZone,
    onStartEdit,
    onCancelEdit,
    onSaveEdit,
    onDelete,
    onToggleResolved,
}: {
    readonly comment: PostComment
    readonly own: boolean
    readonly canWrite: boolean
    readonly busy: boolean
    readonly editing: boolean
    readonly editDraft: string
    readonly onEditDraftChange: (value: string) => void
    readonly timeZone: string
    readonly onStartEdit: () => void
    readonly onCancelEdit: () => void
    readonly onSaveEdit: () => void
    readonly onDelete: () => void
    readonly onToggleResolved: () => void
}) {
    const { say, t, theme, locale } = useApp()
    const author = actedBy(say, comment.authorName, comment.authorVia)
    const resolved = comment.resolvedAt !== null
    const when = formatScheduledDateTime(locale, comment.createdAt, timeZone)
    const quiet = { color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 13 }
    const changes: readonly MenuItem[] = [
        {
            id: 'resolve',
            icon: resolved ? 'restart' : 'check',
            label: resolved ? t('post_comment_reopen_action') : t('post_comment_resolve_action'),
            onPress: onToggleResolved,
        },
        ...(own
            ? [
                  {
                      id: 'edit',
                      icon: 'pen' as const,
                      label: t('post_comment_edit_action'),
                      onPress: onStartEdit,
                  },
              ]
            : []),
    ]
    return (
        <View style={{ flexDirection: 'row', gap: 12 }}>
            <ChannelAvatar
                name={comment.authorName}
                size={32}
                backgroundColor={theme.selected}
                foregroundColor={theme.ink}
            />
            <View style={{ flex: 1, gap: 2 }}>
                <Text
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 14,
                        ...contentTextStyle(author),
                    }}>
                    {author}
                </Text>
                <Text style={quiet}>
                    {[
                        when,
                        ...(comment.authorKind === 'external'
                            ? [t('post_comment_external_label')]
                            : []),
                        ...(resolved ? [t('post_comment_resolved_label')] : []),
                    ].join(', ')}
                </Text>
                {editing ? (
                    <View style={{ gap: 8, marginTop: 6 }}>
                        <TextInput
                            accessibilityLabel={t('post_comment_your_label')}
                            value={editDraft}
                            onChangeText={onEditDraftChange}
                            multiline
                            autoFocus
                            autoCapitalize="sentences"
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(400, locale),
                                fontSize: 16,
                                lineHeight: 22,
                                borderRadius: RADIUS,
                                backgroundColor: theme.surface,
                                padding: 12,
                                minHeight: 64,
                                textAlignVertical: 'top',
                                ...contentTextStyle(editDraft),
                            }}
                        />
                        <View style={{ flexDirection: 'row', gap: 8 }}>
                            <ActionButton
                                label={t('post_comment_save_action')}
                                disabled={busy || editDraft.trim() === ''}
                                onPress={onSaveEdit}
                            />
                            <ActionButton
                                label={t('common_cancel')}
                                variant="ghost"
                                onPress={onCancelEdit}
                            />
                        </View>
                    </View>
                ) : (
                    <Text
                        selectable
                        style={{
                            color: resolved ? theme.muted : theme.ink,
                            fontFamily: fontFor(400, locale),
                            fontSize: 15,
                            lineHeight: 21,
                            marginTop: 2,
                            ...contentTextStyle(comment.body),
                        }}>
                        {comment.body}
                    </Text>
                )}
            </View>
            {canWrite && !editing ? (
                <Menu
                    label={`${t('pub_more_actions')}: ${comment.authorName}`}
                    disabled={busy}
                    groups={[
                        changes,
                        own
                            ? [
                                  {
                                      id: 'delete',
                                      icon: 'trash',
                                      destructive: true,
                                      label: t('post_comment_delete_action'),
                                      onPress: onDelete,
                                  },
                              ]
                            : [],
                    ]}
                    style={{
                        width: 44,
                        height: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                    }}>
                    <SolarIcon name="dots" color={theme.muted} size={20} />
                </Menu>
            ) : null}
        </View>
    )
}
