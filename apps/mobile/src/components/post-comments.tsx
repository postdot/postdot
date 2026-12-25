import type { PostComment } from '@postdot/client'
import { useCallback, useState } from 'react'
import { Pressable, Text, TextInput, View } from 'react-native'

import {
    createPostComment,
    deletePostComment,
    getProjectMembership,
    listPostComments,
    listProjectMembers,
    setPostCommentResolved,
    updatePostComment,
} from '../lib/api'
import { formatScheduledDateTime } from '../lib/dates'
import { queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { ActionButton } from './primitives/ActionButton'

/**
 * The team thread inside the publication sheet: the same conversation the
 * Studio post page shows, scoped to this channel version for new comments.
 * Mentions stay a Studio affordance; the phone adds, edits, deletes and
 * resolves comments. Writes gate on the editor role the server enforces.
 */
export function PostComments({
    postId,
    publicationId,
}: {
    readonly postId: string
    readonly publicationId: string
}) {
    const { t, theme, client, projectId, locale, projectTimeZone } = useApp()
    const [draft, setDraft] = useState('')
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editDraft, setEditDraft] = useState('')
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [failed, setFailed] = useState(false)

    const loadComments = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return await listPostComments(client, projectId, postId, signal)
        },
        [client, projectId, postId]
    )
    const commentsQuery = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.postComments(projectId, postId),
        loadComments
    )
    const loadMembership = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return null
            return await getProjectMembership(client, projectId, signal)
        },
        [client, projectId]
    )
    const membershipQuery = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.projectMembership(projectId),
        loadMembership
    )
    const membership = membershipQuery.data
    const currentUserId = membership?.userId
    const canWrite = membership?.role === 'owner' || membership?.role === 'editor'
    const loadMembers = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return await listProjectMembers(client, projectId, signal)
        },
        [client, projectId]
    )
    const membersQuery = useCachedQuery(
        client === null || projectId === null ? null : `project-members:${projectId}`,
        loadMembers
    )
    const comments = commentsQuery.data ?? []
    // A solo project shows the thread only once there is something to read,
    // such as an external reviewer's comment.
    if ((membersQuery.data?.length ?? 0) <= 1 && comments.length === 0) return null

    async function run(write: () => Promise<unknown>, after?: () => void) {
        if (client === null || projectId === null || busy) return
        setBusy(true)
        setFailed(false)
        try {
            await write()
            after?.()
            await commentsQuery.refresh()
        } catch {
            setFailed(true)
        } finally {
            setBusy(false)
        }
    }

    function submit() {
        const body = draft.trim()
        if (body === '' || client === null || projectId === null) return
        void run(
            () => createPostComment(client, projectId, postId, publicationId, body),
            () => setDraft('')
        )
    }

    return (
        <View style={{ marginTop: 20 }}>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(600, locale),
                    fontSize: 16,
                }}>
                {t('post_comment_thread_title')}
            </Text>
            {comments.length === 0 ? (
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
                            confirmingDelete={confirmDeleteId === comment.id}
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
                            onAskDelete={() => setConfirmDeleteId(comment.id)}
                            onCancelDelete={() => setConfirmDeleteId(null)}
                            onDelete={() => {
                                if (client === null || projectId === null) return
                                void run(
                                    () => deletePostComment(client, projectId, postId, comment.id),
                                    () => setConfirmDeleteId(null)
                                )
                            }}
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
            {failed ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.danger, marginTop: 10 }}>
                    {t('api_request_failed')}
                </Text>
            ) : null}
            {canWrite ? (
                <View style={{ marginTop: 14 }}>
                    <Text style={{ color: theme.ink, fontSize: 14, fontWeight: '500' }}>
                        {t('post_comment_your_label')}
                    </Text>
                    <TextInput
                        value={draft}
                        onChangeText={setDraft}
                        multiline
                        autoCapitalize="sentences"
                        placeholderTextColor={theme.muted}
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(400, locale),
                            fontSize: 16,
                            lineHeight: 22,
                            borderWidth: 1,
                            borderColor: theme.border,
                            borderRadius: RADIUS,
                            padding: 10,
                            minHeight: 72,
                            textAlignVertical: 'top',
                            marginTop: 6,
                            ...contentTextStyle(draft),
                        }}
                    />
                    <View style={{ marginTop: 8, alignSelf: 'flex-start' }}>
                        <ActionButton
                            label={t('post_comment_submit')}
                            onPress={submit}
                            disabled={draft.trim() === '' || busy}
                            loading={busy}
                        />
                    </View>
                </View>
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
    confirmingDelete,
    timeZone,
    onStartEdit,
    onCancelEdit,
    onSaveEdit,
    onAskDelete,
    onCancelDelete,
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
    readonly confirmingDelete: boolean
    readonly timeZone: string
    readonly onStartEdit: () => void
    readonly onCancelEdit: () => void
    readonly onSaveEdit: () => void
    readonly onAskDelete: () => void
    readonly onCancelDelete: () => void
    readonly onDelete: () => void
    readonly onToggleResolved: () => void
}) {
    const { t, theme, locale } = useApp()
    const resolved = comment.resolvedAt !== null
    const controlStyle = {
        color: theme.muted,
        fontSize: 13,
        textDecorationLine: 'underline' as const,
    }
    const when = formatScheduledDateTime(locale, comment.createdAt, timeZone)
    return (
        <View>
            <View
                style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 6 }}>
                <Text
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 14,
                    }}>
                    {comment.authorName}
                </Text>
                {comment.authorKind === 'external' ? (
                    <Text style={{ color: theme.muted, fontSize: 12 }}>
                        {t('post_comment_external_label')}
                    </Text>
                ) : null}
                {resolved ? (
                    <Text style={{ color: theme.muted, fontSize: 12 }}>
                        {t('post_comment_resolved_label')}
                    </Text>
                ) : null}
                <Text style={{ color: theme.muted, fontSize: 12 }}>{when}</Text>
            </View>
            {editing ? (
                <View style={{ marginTop: 6 }}>
                    <TextInput
                        value={editDraft}
                        onChangeText={onEditDraftChange}
                        multiline
                        autoCapitalize="sentences"
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(400, locale),
                            fontSize: 16,
                            lineHeight: 22,
                            borderWidth: 1,
                            borderColor: theme.border,
                            borderRadius: RADIUS,
                            padding: 10,
                            minHeight: 64,
                            textAlignVertical: 'top',
                            ...contentTextStyle(editDraft),
                        }}
                    />
                    <View style={{ flexDirection: 'row', gap: 14, marginTop: 6 }}>
                        <Pressable onPress={onSaveEdit} disabled={busy || editDraft.trim() === ''}>
                            <Text style={{ ...controlStyle, color: theme.ink }}>
                                {t('post_comment_save_action')}
                            </Text>
                        </Pressable>
                        <Pressable onPress={onCancelEdit}>
                            <Text style={controlStyle}>{t('common_cancel')}</Text>
                        </Pressable>
                    </View>
                </View>
            ) : (
                <>
                    <Text
                        style={{
                            color: resolved ? theme.muted : theme.ink,
                            fontSize: 15,
                            lineHeight: 21,
                            marginTop: 3,
                            ...contentTextStyle(comment.body),
                        }}>
                        {comment.body}
                    </Text>
                    {canWrite ? (
                        confirmingDelete ? (
                            <View style={{ flexDirection: 'row', gap: 14, marginTop: 6 }}>
                                <Pressable onPress={onDelete} disabled={busy}>
                                    <Text style={{ ...controlStyle, color: theme.danger }}>
                                        {t('post_comment_delete_action')}
                                    </Text>
                                </Pressable>
                                <Pressable onPress={onCancelDelete}>
                                    <Text style={controlStyle}>{t('common_cancel')}</Text>
                                </Pressable>
                            </View>
                        ) : (
                            <View
                                style={{
                                    flexDirection: 'row',
                                    flexWrap: 'wrap',
                                    gap: 14,
                                    marginTop: 6,
                                }}>
                                {own ? (
                                    <>
                                        <Pressable onPress={onStartEdit}>
                                            <Text style={controlStyle}>
                                                {t('post_comment_edit_action')}
                                            </Text>
                                        </Pressable>
                                        <Pressable onPress={onAskDelete}>
                                            <Text style={controlStyle}>
                                                {t('post_comment_delete_action')}
                                            </Text>
                                        </Pressable>
                                    </>
                                ) : null}
                                <Pressable onPress={onToggleResolved} disabled={busy}>
                                    <Text style={controlStyle}>
                                        {resolved
                                            ? t('post_comment_reopen_action')
                                            : t('post_comment_resolve_action')}
                                    </Text>
                                </Pressable>
                            </View>
                        )
                    ) : null}
                </>
            )}
        </View>
    )
}
