import {
    LegendList,
    type LegendListRef,
    type LegendListRenderItemProps,
} from '@legendapp/list/react-native'
import * as Haptics from 'expo-haptics'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    ActivityIndicator,
    Pressable,
    RefreshControl,
    StyleSheet,
    Text,
    TextInput,
    View,
} from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import { channelAvatarSource } from '../components/brand/channel-avatar-source'
import { ChannelAvatar } from '../components/brand/ChannelAvatar'
import { useWritingHelp } from '../components/compose/WritingHelpSheet'
import { SolarIcon, type IconName } from '../components/Icon'
import { ActionButton } from '../components/primitives/ActionButton'
import { showToast } from '../components/Toast'
import { ErrorBanner, LoadingRow, Screen, TitleRow } from '../components/ui'
import {
    channelImageUrl,
    getPublicationEditor,
    isAuthenticationError,
    isTimeoutError,
    listChannels,
    listProjectInboxPage,
    MobileApiError,
    sendPublicationReply,
    type ProjectInboxComment,
    type ProjectInboxPage,
} from '../lib/api'
import { formatDateTime, formatLocaleNumber } from '../lib/dates'
import {
    appendInboxPage,
    canReplyToComment,
    inboxAuthorLabel,
    inboxCommentKey,
    replyRandomByte,
    replyRequestId,
    type InboxStatusFilter,
} from '../lib/inbox'
import { channelVersionText } from '../lib/publication-detail'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_MD, RADIUS_SM } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { draftReply, helpFailure } from '../lib/writing-help'

const PAGE_LIMIT = 50
const filterOrder: readonly InboxStatusFilter[] = ['all', 'unreplied']

function nativeHaptic(run: () => Promise<void>) {
    if (process.env.EXPO_OS !== 'web') void run().catch(() => undefined)
}

/**
 * One underline tab with its plain count, the queue filter pattern: the
 * active tab carries a 2 px rule, counts stay muted numbers.
 */
function FilterTab({
    label,
    count,
    selected,
    onPress,
}: {
    readonly label: string
    readonly count: number
    readonly selected: boolean
    readonly onPress: () => void
}) {
    const { theme, locale } = useApp()
    const shownCount = formatLocaleNumber(locale, count)
    return (
        <Pressable
            accessibilityRole="tab"
            accessibilityLabel={count > 0 ? `${label} ${shownCount}` : label}
            accessibilityState={{ selected }}
            onPress={() => {
                nativeHaptic(() => Haptics.selectionAsync())
                onPress()
            }}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                minHeight: 48,
                paddingHorizontal: 14,
                opacity: pressed ? 0.7 : 1,
            })}>
            <Text
                style={{
                    color: selected ? theme.ink : theme.muted,
                    fontFamily: fontFor(selected ? 600 : 500, locale),
                    fontSize: 14,
                }}>
                {label}
            </Text>
            {count > 0 ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(500, locale),
                        fontSize: 13,
                        fontVariant: ['tabular-nums'],
                    }}>
                    {shownCount}
                </Text>
            ) : null}
            <View
                style={{
                    position: 'absolute',
                    start: 14,
                    end: 14,
                    bottom: 0,
                    height: 2,
                    backgroundColor: selected ? theme.ink : 'transparent',
                }}
            />
        </Pressable>
    )
}

/**
 * Every comment on the project's own publications in one list, newest
 * first, with the reply state on each row. A row opens where it is: the whole
 * comment, what it answers, and a field to reply in, without leaving the list.
 */
export function InboxScreen() {
    const { t, client, projectId, theme, connection, locale, projectTimeZone, expireSession } =
        useApp()
    const [filter, setFilter] = useState<InboxStatusFilter>('all')
    const [openKey, setOpenKey] = useState<string | null>(null)
    // What was being written stays with its comment while another one is read.
    const drafts = useRef(new Map<string, string>())
    const list = useRef<LegendListRef>(null)
    /** The comment opened from its "Reply": the keyboard comes with it. */
    const writeAtOnce = useRef<string | null>(null)
    const [loadingMore, setLoadingMore] = useState(false)
    const [loadMoreFailed, setLoadMoreFailed] = useState(false)

    const loadPage = useCallback(
        async (signal: AbortSignal): Promise<ProjectInboxPage> => {
            if (client === null || projectId === null) {
                return { comments: [], total: 0, unrepliedCount: 0, nextOffset: null }
            }
            return listProjectInboxPage(client, projectId, {
                ...(filter === 'all' ? {} : { status: filter }),
                limit: PAGE_LIMIT,
                signal,
            })
        },
        [client, projectId, filter]
    )
    const inbox = useCachedQuery(
        projectId === null ? null : queryKeys.inboxFilter(projectId, filter),
        loadPage
    )
    const loadChannels = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listChannels(client, projectId, signal)
        },
        [client, projectId]
    )
    const channelList = useCachedQuery(
        projectId === null ? null : queryKeys.channels(projectId),
        loadChannels
    )
    const channelById = useMemo(
        () => new Map((channelList.data ?? []).map(channel => [channel.id, channel])),
        [channelList.data]
    )
    const avatarByChannelId = useMemo(() => {
        const map = new Map(
            (channelList.data ?? []).map(channel => [
                channel.id,
                channelAvatarSource({
                    channelId: channel.id,
                    imageUrl: channelImageUrl(channel),
                    serverUrl: connection?.serverUrl ?? null,
                    credentials: connection?.credentials ?? null,
                }),
            ])
        )
        return map
    }, [channelList.data, connection])

    useEffect(() => {
        if (isAuthenticationError(inbox.error)) void expireSession()
    }, [inbox.error, expireSession])

    const page = inbox.data ?? null
    const comments = page?.comments ?? null
    const total = page?.total ?? 0
    const unreplied = page?.unrepliedCount ?? 0
    const nextOffset = page?.nextOffset ?? null
    const error = inbox.error === null ? null : isTimeoutError(inbox.error) ? 'timeout' : 'error'
    const isEmptyAll = filter === 'all' && total === 0 && comments !== null
    const isFilterEmpty =
        filter !== 'all' && comments !== null && comments.length === 0 && total > 0

    const loadMore = useCallback(async () => {
        if (client === null || projectId === null) return
        const current = inbox.data
        if (current === undefined || current.nextOffset === null) return
        setLoadingMore(true)
        setLoadMoreFailed(false)
        try {
            const next = await listProjectInboxPage(client, projectId, {
                ...(filter === 'all' ? {} : { status: filter }),
                limit: PAGE_LIMIT,
                offset: current.nextOffset,
            })
            if (
                queryCache.peek<ProjectInboxPage>(queryKeys.inboxFilter(projectId, filter)) !==
                current
            ) {
                return
            }
            inbox.mutate({
                ...next,
                comments: appendInboxPage(current.comments, next.comments),
            })
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setLoadMoreFailed(true)
        } finally {
            setLoadingMore(false)
        }
    }, [client, projectId, filter, inbox, expireSession])

    const toggle = useCallback((comment: ProjectInboxComment) => {
        nativeHaptic(() => Haptics.selectionAsync())
        const key = inboxCommentKey(comment)
        if (writeAtOnce.current !== key) writeAtOnce.current = null
        setOpenKey(current => (current === key ? null : key))
    }, [])

    const renderRow = useCallback(
        ({ item: comment, index }: LegendListRenderItemProps<ProjectInboxComment>) => {
            const key = inboxCommentKey(comment)
            const open = key === openKey
            const channel = channelById.get(comment.channelId)
            const author = inboxAuthorLabel(comment)
            const canReply = canReplyToComment(comment)
            return (
                <View
                    style={{
                        backgroundColor: theme.surface,
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.border,
                    }}>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${comment.channelName} ${author ?? ''}`.trim()}
                        accessibilityState={{ expanded: open }}
                        onPress={() => toggle(comment)}
                        style={({ pressed }) => ({
                            paddingHorizontal: 16,
                            paddingVertical: 12,
                            gap: 4,
                            opacity: pressed ? 0.7 : 1,
                        })}>
                        <View
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 10,
                                paddingBottom: 4,
                            }}>
                            <ChannelAvatar
                                name={channel?.name ?? comment.channelName}
                                imageSource={avatarByChannelId.get(comment.channelId) ?? null}
                                profileId={channel?.profileId}
                                size={36}
                            />
                            <View style={{ flex: 1 }}>
                                <Text
                                    numberOfLines={1}
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(comment.replied ? 500 : 600, locale),
                                        fontSize: 15,
                                        lineHeight: 20,
                                        ...contentTextStyle(author ?? comment.channelName),
                                    }}>
                                    {author ?? comment.channelName}
                                </Text>
                                {author === null ? null : (
                                    <Text
                                        numberOfLines={1}
                                        style={{
                                            color: theme.muted,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 13,
                                            lineHeight: 18,
                                            ...contentTextStyle(comment.channelName),
                                        }}>
                                        {comment.channelName}
                                    </Text>
                                )}
                            </View>
                            <View style={{ alignItems: 'flex-end' }}>
                                <Text
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 13,
                                        lineHeight: 20,
                                        fontVariant: ['tabular-nums'],
                                    }}>
                                    {formatDateTime(locale, comment.publishedAt, projectTimeZone)}
                                </Text>
                                <Text
                                    style={{
                                        color: comment.replied ? theme.muted : theme.attention,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 13,
                                        lineHeight: 18,
                                    }}>
                                    {comment.replied
                                        ? t('inbox_replied_label')
                                        : t('inbox_unreplied_label')}
                                </Text>
                            </View>
                        </View>
                        <Text
                            {...(open ? { selectable: true } : { numberOfLines: 3 })}
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(comment.replied ? 400 : 600, locale),
                                fontSize: 15,
                                lineHeight: 20,
                                ...contentTextStyle(comment.body),
                            }}>
                            {comment.body}
                        </Text>
                        {open ? null : (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                                <Text
                                    numberOfLines={1}
                                    style={{
                                        flex: 1,
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 13,
                                        ...contentTextStyle(comment.parentPublicationSnippet),
                                    }}>
                                    {comment.parentPublicationSnippet}
                                </Text>
                                {canReply ? (
                                    <Pressable
                                        accessibilityRole="button"
                                        accessibilityLabel={`${t('inbox_reply')}, ${author ?? comment.channelName}`}
                                        hitSlop={14}
                                        onPress={() => {
                                            writeAtOnce.current = key
                                            toggle(comment)
                                        }}>
                                        <Text
                                            style={{
                                                color: theme.ink,
                                                fontFamily: fontFor(600, locale),
                                                fontSize: 13,
                                            }}>
                                            {t('inbox_reply')}
                                        </Text>
                                    </Pressable>
                                ) : null}
                            </View>
                        )}
                    </Pressable>
                    {open ? (
                        <OpenComment
                            comment={comment}
                            focused={writeAtOnce.current === key}
                            draft={drafts.current.get(key) ?? ''}
                            onDraft={text => drafts.current.set(key, text)}
                            onWriting={() =>
                                // Once the keyboard is up, what is answered stays in view above it.
                                setTimeout(
                                    () =>
                                        void list.current?.scrollToIndex({
                                            index,
                                            animated: true,
                                            viewPosition: 0,
                                        }),
                                    260
                                )
                            }
                        />
                    ) : null}
                </View>
            )
        },
        [avatarByChannelId, channelById, locale, openKey, projectTimeZone, t, theme, toggle]
    )

    const renderEmpty = useCallback(() => {
        if (isFilterEmpty) {
            return (
                <View
                    style={{
                        alignItems: 'center',
                        paddingVertical: 48,
                        paddingHorizontal: 24,
                        gap: 12,
                    }}>
                    <SolarIcon name="chat" color={theme.muted} size={32} />
                    <Text
                        accessibilityRole="header"
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 17,
                            textAlign: 'center',
                        }}>
                        {t('inbox_no_results_title')}
                    </Text>
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                            textAlign: 'center',
                        }}>
                        {t('inbox_no_results_body')}
                    </Text>
                    <ActionButton
                        label={t('queue_filter_all')}
                        variant="ghost"
                        onPress={() => setFilter('all')}
                    />
                </View>
            )
        }
        if (isEmptyAll) {
            return (
                <View
                    style={{
                        alignItems: 'center',
                        paddingVertical: 48,
                        paddingHorizontal: 24,
                        gap: 12,
                    }}>
                    <SolarIcon name="chat" color={theme.muted} size={32} />
                    <Text
                        accessibilityRole="header"
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 17,
                            textAlign: 'center',
                        }}>
                        {t('inbox_empty_title')}
                    </Text>
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                            textAlign: 'center',
                        }}>
                        {t('inbox_empty_body')}
                    </Text>
                </View>
            )
        }
        return null
    }, [isFilterEmpty, isEmptyAll, theme, locale, t])

    const renderFooter = useCallback(() => {
        if (nextOffset === null && !loadMoreFailed) return null
        return (
            <View style={{ paddingHorizontal: 16, paddingTop: 16, gap: 12 }}>
                {loadMoreFailed ? (
                    <ErrorBanner
                        message={
                            error === 'timeout' ? t('request_timeout') : t('inbox_load_failed')
                        }
                        onRetry={() => void loadMore()}
                    />
                ) : null}
                {nextOffset !== null ? (
                    <ActionButton
                        label={loadingMore ? t('common_loading') : t('inbox_load_more')}
                        variant="secondary"
                        loading={loadingMore}
                        disabled={loadingMore}
                        onPress={() => void loadMore()}
                    />
                ) : null}
            </View>
        )
    }, [nextOffset, loadMoreFailed, loadingMore, error, t, loadMore])

    return (
        <Screen>
            <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
                    <TitleRow title={t('inbox_title')} />
                </View>
                <View
                    style={{
                        backgroundColor: theme.surface,
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.border,
                    }}>
                    <View style={{ flexDirection: 'row' }}>
                        {filterOrder.map(value => (
                            <FilterTab
                                key={value}
                                label={
                                    value === 'all'
                                        ? t('inbox_filter_all')
                                        : t('inbox_unreplied_tab')
                                }
                                count={value === 'all' ? total : unreplied}
                                selected={filter === value}
                                onPress={() => setFilter(value)}
                            />
                        ))}
                    </View>
                </View>
                {error !== null && comments !== null ? (
                    <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
                        <ErrorBanner
                            message={
                                error === 'timeout' ? t('request_timeout') : t('inbox_load_failed')
                            }
                            onRetry={() => void inbox.refresh()}
                        />
                    </View>
                ) : null}
                {comments === null ? (
                    <View style={{ paddingHorizontal: 16, paddingTop: 24 }}>
                        {inbox.isLoading || error === null ? (
                            <LoadingRow label={t('common_loading')} />
                        ) : (
                            <ErrorBanner
                                message={
                                    error === 'timeout'
                                        ? t('request_timeout')
                                        : t('inbox_load_failed')
                                }
                                onRetry={() => void inbox.refresh()}
                            />
                        )}
                    </View>
                ) : (
                    <LegendList
                        ref={list}
                        extraData={openKey}
                        keyboardShouldPersistTaps="handled"
                        key={`${locale}:${filter}`}
                        data={comments}
                        keyExtractor={(comment: ProjectInboxComment) => inboxCommentKey(comment)}
                        estimatedItemSize={96}
                        renderItem={renderRow}
                        ListEmptyComponent={renderEmpty}
                        ListFooterComponent={renderFooter}
                        contentContainerStyle={{ paddingBottom: 24 }}
                        refreshControl={
                            <RefreshControl
                                refreshing={inbox.isRefreshing}
                                onRefresh={() => void inbox.refresh()}
                                tintColor={theme.action}
                            />
                        }
                    />
                )}
            </KeyboardAvoidingView>
        </Screen>
    )
}

/** The rest of a comment under its row: what it answers, and where to reply. */
function OpenComment({
    comment,
    focused,
    draft,
    onDraft,
    onWriting,
}: {
    readonly comment: ProjectInboxComment
    readonly focused: boolean
    readonly draft: string
    readonly onDraft: (text: string) => void
    readonly onWriting: () => void
}) {
    const { say, t, client, projectId, theme, locale, expireSession, connection } = useApp()
    const helpOffered = useWritingHelp()
    const [drafting, setDrafting] = useState(false)
    const [draftNote, setDraftNote] = useState<string | null>(null)
    const [publicationText, setPublicationText] = useState<string | null>(null)
    const [replyText, setReplyText] = useState(draft)
    const [sending, setSending] = useState(false)
    const [sendError, setSendError] = useState<string | null>(null)
    const pendingRequest = useRef<{
        readonly key: string
        readonly text: string
        readonly requestId: string
    } | null>(null)
    const canReply = canReplyToComment(comment)
    const typed = useRef(draft)
    const write = (text: string) => {
        typed.current = text
        setReplyText(text)
        onDraft(text)
    }

    useEffect(() => {
        if (client === null || projectId === null) return
        let cancelled = false
        void (async () => {
            try {
                const editor = await getPublicationEditor(client, projectId, comment.publicationId)
                if (cancelled) return
                const text = channelVersionText(editor)
                const joined = [text.headline, text.body]
                    .filter(part => part.trim().length > 0)
                    .join('\n')
                if (joined.length > 0) setPublicationText(joined)
            } catch {
                // The snippet the inbox row already carries stays as context.
            }
        })()
        return () => {
            cancelled = true
        }
    }, [client, projectId, comment.publicationId])

    /** Writes a first reply in the field; sending stays the person's act. */
    async function suggestReply() {
        if (connection === null || projectId === null || drafting) return
        setDrafting(true)
        setDraftNote(null)
        setSendError(null)
        try {
            const reply = await draftReply(connection, projectId, comment)
            // Words typed while it was thinking are the person's: they stay.
            if (typed.current.trim() === '') write(reply)
            setDraftNote(say('inbox_assist_draft_ready_message'))
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setSendError(say(helpFailure(caught, studioKey('inbox_assist_failed_message'))))
        } finally {
            setDrafting(false)
        }
    }

    async function sendReply() {
        if (client === null || projectId === null || sending) return
        const text = replyText.trim()
        if (text.length === 0) return
        const key = inboxCommentKey(comment)
        // A retry after an uncertain outcome reuses the original request id.
        const pending = pendingRequest.current
        const requestId =
            pending?.key === key && pending.text === text
                ? pending.requestId
                : replyRequestId(replyRandomByte)
        pendingRequest.current = { key, text, requestId }
        setSending(true)
        setSendError(null)
        try {
            await sendPublicationReply(client, projectId, comment.publicationId, {
                requestId,
                parentUri: comment.id,
                text,
            })
            pendingRequest.current = null
            write('')
            showToast(t('inbox_reply_sent'))
            nativeHaptic(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success))
            queryCache.invalidate(queryKeys.inbox(projectId))
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            // A definite refusal (4xx) retires the request id; an uncertain
            // outcome (timeout or 5xx) keeps it so a retry cannot double-send.
            if (caught instanceof MobileApiError && caught.status >= 400 && caught.status < 500) {
                pendingRequest.current = null
            }
            setSendError(isTimeoutError(caught) ? t('request_timeout') : t('pub_action_failed'))
        } finally {
            setSending(false)
        }
    }

    const ready = replyText.trim() !== '' && !sending && !drafting
    return (
        <View style={{ paddingHorizontal: 16, paddingBottom: 14, gap: 10 }}>
            <View
                accessibilityLabel={t('inbox_publication')}
                style={{ borderRadius: RADIUS_SM, backgroundColor: theme.recessed, padding: 12 }}>
                <Text
                    selectable
                    numberOfLines={6}
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                        lineHeight: 20,
                        ...contentTextStyle(publicationText ?? comment.parentPublicationSnippet),
                    }}>
                    {publicationText ?? comment.parentPublicationSnippet}
                </Text>
            </View>
            {!canReply ? null : (
                <View
                    style={{
                        flexDirection: 'row',
                        alignItems: 'flex-end',
                        borderWidth: 1,
                        borderColor: theme.border,
                        borderRadius: RADIUS_MD,
                        borderCurve: 'continuous',
                        backgroundColor: theme.background,
                        paddingStart: 14,
                        paddingEnd: 4,
                    }}>
                    <TextInput
                        value={replyText}
                        onChangeText={write}
                        autoFocus={focused}
                        onFocus={onWriting}
                        placeholder={t('inbox_reply_placeholder')}
                        placeholderTextColor={theme.muted}
                        accessibilityLabel={t('inbox_reply_label')}
                        editable={!sending}
                        multiline
                        maxLength={8000}
                        style={{
                            flex: 1,
                            minHeight: 48,
                            maxHeight: 160,
                            paddingVertical: 12,
                            color: theme.ink,
                            fontFamily: fontFor(400, locale),
                            fontSize: 16,
                            textAlignVertical: 'center',
                            ...contentTextStyle(replyText || t('inbox_reply_placeholder')),
                        }}
                    />
                    {/* Help writes the first words: with some there already, it has nothing to do. */}
                    {helpOffered && replyText === '' ? (
                        <ReplyKey
                            icon="spark"
                            label={say('inbox_assist_draft_button')}
                            busy={drafting}
                            onPress={() => void suggestReply()}
                        />
                    ) : null}
                    <ReplyKey
                        strong
                        icon="arrowUp"
                        label={t('inbox_reply_send')}
                        busy={sending}
                        disabled={!ready}
                        onPress={() => void sendReply()}
                    />
                </View>
            )}
            {sendError === null && (draftNote === null || replyText === '') ? null : (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{
                        color: sendError === null ? theme.muted : theme.danger,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        lineHeight: 18,
                    }}>
                    {sendError ?? draftNote}
                </Text>
            )}
        </View>
    )
}

function ReplyKey({
    icon,
    label,
    strong = false,
    busy,
    disabled = false,
    onPress,
}: {
    readonly icon: IconName
    readonly label: string
    readonly strong?: boolean
    readonly busy: boolean
    readonly disabled?: boolean
    readonly onPress: () => void
}) {
    const { theme } = useApp()
    const ink = strong ? theme.actionInk : theme.ink
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled: disabled || busy, busy }}
            disabled={disabled || busy}
            hitSlop={4}
            onPress={onPress}
            style={({ pressed }) => ({
                width: 40,
                height: 40,
                marginVertical: 4,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS_SM,
                backgroundColor: strong ? theme.action : 'transparent',
                opacity: disabled && !busy ? 0.3 : pressed ? 0.6 : 1,
            })}>
            {busy ? (
                <ActivityIndicator size="small" color={ink} />
            ) : (
                <SolarIcon name={icon} color={ink} size={20} />
            )}
        </Pressable>
    )
}
