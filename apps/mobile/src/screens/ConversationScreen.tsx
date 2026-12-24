import { displayAssistantReferences } from '@postdot/core'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { FlatList, Pressable, Text, TextInput, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { SafeAreaView } from 'react-native-safe-area-context'

import { AssistantApproval } from '../components/assistant-approval'
import { AssistantBlocks } from '../components/assistant-blocks'
import { SolarIcon } from '../components/Icon'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { EmptyState, ErrorBanner, LoadingRow } from '../components/ui'
import {
    decideSharedApproval,
    deleteSharedConversation,
    getSharedConversation,
    getSharedStatus,
    isAuthenticationError,
    listAssistantModelChoices,
    listSharedMentionCandidates,
    listSharedMessages,
    sendSharedMessage,
    setSharedConversationState,
    stopSharedTurn,
    updateSharedConversation,
    type AssistantModelChoices,
} from '../lib/api'
import {
    applyMentionTokens,
    assistantBlockKind,
    fillPlaceholders,
    historyCursor,
    mergeSharedMessages,
    messageAuthorLabel,
    stopPosition,
    turnIsBusy,
    unanswered,
    waitingApprovals,
    type AssistantBlockKind,
    type SharedApprovalCard,
    type SharedConversation,
    type SharedMessage,
    type SharedPersonReference,
    type SharedTurnStatus,
} from '../lib/assistant'
import { parseAssistantBlocks } from '../lib/assistant-blocks'
import { streamSharedEvents } from '../lib/assistant-stream'
import { formatLocaleNumber } from '../lib/dates'
import { replyRandomByte, replyRequestId } from '../lib/inbox'
import { invalidateProjectQueries, queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'

const POLL_MS = 2500
const STREAM_RETRY_MS = 5000

/**
 * One shared conversation: committed messages behind a durable cursor, live
 * turn state from the event stream (polling stays the fallback), a composer
 * that sends or stops the live turn, people mentions, the model sheet and the
 * conversation actions the caller's permissions allow. Approval cards for
 * parked effects are decided here, from the snapshot the server pinned.
 */
export function ConversationScreen({
    conversationId,
    onClose,
}: {
    readonly conversationId: string
    readonly onClose: () => void
}) {
    const app = useApp()
    const { say, t, client, connection, projectId, theme, locale, rtl } = app
    const { expireSession, openPublication } = app
    const router = useRouter()
    const [conversation, setConversation] = useState<SharedConversation | null>(null)
    const [messages, setMessages] = useState<readonly SharedMessage[]>([])
    const [status, setStatus] = useState<SharedTurnStatus | null>(null)
    const [loaded, setLoaded] = useState(false)
    const [loadFailed, setLoadFailed] = useState(false)
    const [block, setBlock] = useState<AssistantBlockKind | null>(null)
    const [draft, setDraft] = useState('')
    const [sending, setSending] = useState(false)
    const [sendFailed, setSendFailed] = useState(false)
    const [stopping, setStopping] = useState(false)
    const [approvalBusy, setApprovalBusy] = useState<string | null>(null)
    const [approvalFailed, setApprovalFailed] = useState<string | null>(null)
    const [menuOpen, setMenuOpen] = useState(false)
    const [modelOpen, setModelOpen] = useState(false)
    const [models, setModels] = useState<AssistantModelChoices | 'failed' | 'none' | null>(null)
    const [mentionOpen, setMentionOpen] = useState(false)
    const [people, setPeople] = useState<readonly SharedPersonReference[] | null>(null)
    const [mentionRefs, setMentionRefs] = useState<readonly SharedPersonReference[]>([])
    const [renameOpen, setRenameOpen] = useState(false)
    const [deleteOpen, setDeleteOpen] = useState(false)
    const [renameDraft, setRenameDraft] = useState('')
    const [manageBusy, setManageBusy] = useState(false)
    const [manageFailed, setManageFailed] = useState(false)
    const listRef = useRef<FlatList<SharedMessage>>(null)
    const stickRef = useRef(true)
    const cursorRef = useRef(0)
    const messagesRef = useRef<readonly SharedMessage[]>([])
    const silentRef = useRef<string | null>(null)
    const [silentId, setSilentId] = useState<string | null>(null)
    const [waited, setWaited] = useState(0)
    const pendingRef = useRef<{ readonly sendId: string; readonly content: string } | null>(null)
    const clientRef = useRef(client)
    clientRef.current = client
    const connectionRef = useRef(connection)
    connectionRef.current = connection

    const poll = useCallback(async () => {
        const activeClient = clientRef.current
        if (activeClient === null) return
        try {
            const [nextStatus, nextMessages] = await Promise.all([
                getSharedStatus(activeClient, conversationId),
                listSharedMessages(activeClient, conversationId, cursorRef.current),
            ])
            setStatus(nextStatus)
            const known = mergeSharedMessages(messagesRef.current, nextMessages)
            messagesRef.current = known
            setMessages(known)
            cursorRef.current = historyCursor(known, cursorRef.current)
            // The two reads can fall on either side of an answer: silence is only
            // believed when the next poll finds it too.
            const silent = unanswered(known, nextStatus)?.id ?? null
            setSilentId(silent !== null && silent === silentRef.current ? silent : null)
            silentRef.current = silent
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            // A failed poll keeps what is on screen; the next one retries.
        }
    }, [conversationId, expireSession])

    const loadAll = useCallback(async () => {
        const activeClient = clientRef.current
        if (activeClient === null) return
        try {
            const [detail, history] = await Promise.all([
                getSharedConversation(activeClient, conversationId),
                listSharedMessages(activeClient, conversationId, 0),
            ])
            setConversation(detail.conversation)
            setStatus(detail.status)
            messagesRef.current = history
            setMessages(history)
            cursorRef.current = historyCursor(history, 0)
            setLoaded(true)
            setLoadFailed(false)
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setBlock(assistantBlockKind(caught))
            setLoadFailed(true)
            setLoaded(true)
        }
    }, [conversationId, expireSession])

    useEffect(() => {
        void loadAll()
        const timer = setInterval(() => void poll(), POLL_MS)
        return () => clearInterval(timer)
    }, [loadAll, poll])

    // The server streams committed turn states; each one refreshes the
    // transcript at once instead of waiting for the next poll. A refused or
    // dropped stream is not an error: polling keeps the screen current, and
    // the stream reconnects while the screen stays open.
    useEffect(() => {
        if (!loaded || connection === null) return
        const controller = new AbortController()
        let retry: ReturnType<typeof setTimeout> | null = null
        let closed = false
        const run = async () => {
            try {
                await streamSharedEvents({
                    connection,
                    conversationId,
                    cursor: cursorRef.current,
                    signal: controller.signal,
                    onTurn: () => void poll(),
                })
            } catch {
                // A dropped or refused stream keeps the polling fallback.
            }
            if (closed) return
            retry = setTimeout(() => void run(), STREAM_RETRY_MS)
        }
        void run()
        return () => {
            closed = true
            controller.abort()
            if (retry !== null) clearTimeout(retry)
        }
    }, [conversationId, connection, loaded, poll])

    const busy = turnIsBusy(status)
    const approvals = waitingApprovals(status)

    // An answer can have made or changed anything in the project.
    const wasBusy = useRef(false)
    useEffect(() => {
        if (wasBusy.current && !busy && projectId !== null) invalidateProjectQueries(projectId)
        wasBusy.current = busy
        setWaited(0)
        if (!busy) return
        const since = Date.now()
        const timer = setInterval(() => setWaited(Math.round((Date.now() - since) / 1000)), 1000)
        return () => clearInterval(timer)
    }, [busy, projectId])
    const silent = busy || sending ? undefined : messages.find(({ id }) => id === silentId)
    const canManage = conversation?.permissions.manage === true
    const canDelete = conversation?.permissions.delete === true
    const archived = conversation?.state === 'archived'

    async function send() {
        const content = applyMentionTokens(draft.trim(), mentionRefs)
        if (content.length === 0) return
        setDraft('')
        await sendText(content)
        setMentionRefs([])
    }

    async function sendText(content: string) {
        const activeClient = clientRef.current
        if (activeClient === null || sending || content.length === 0) return
        const pending = pendingRef.current
        const sendId =
            pending !== null && pending.content === content
                ? pending.sendId
                : replyRequestId(replyRandomByte)
        pendingRef.current = { sendId, content }
        setSending(true)
        setSendFailed(false)
        try {
            await sendSharedMessage(activeClient, conversationId, sendId, content)
            pendingRef.current = null
            stickRef.current = true
            void poll()
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setSendFailed(true)
        } finally {
            setSending(false)
        }
    }

    async function stop() {
        const activeClient = clientRef.current
        const position = stopPosition(status)
        if (activeClient === null || position === null || stopping) return
        setStopping(true)
        try {
            await stopSharedTurn(activeClient, conversationId, position)
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            // The turn already ended or moved; the next poll shows the truth.
        } finally {
            setStopping(false)
            void poll()
        }
    }

    async function decide(approval: SharedApprovalCard, decision: 'approve' | 'decline') {
        if (connection === null || approvalBusy !== null) return
        setApprovalBusy(approval.callId)
        setApprovalFailed(null)
        try {
            await decideSharedApproval(
                connection,
                conversationId,
                approval.position,
                approval.callId,
                decision
            )
            await poll()
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setApprovalFailed(approval.callId)
            // The card may have expired or the turn moved; the poll shows it.
            await poll()
        } finally {
            setApprovalBusy(null)
        }
    }

    const openMenu = useCallback(() => {
        setManageFailed(false)
        setMenuOpen(true)
    }, [])

    async function rename() {
        if (connection === null || conversation === null || manageBusy) return
        const title = renameDraft.trim()
        if (title.length === 0) return
        setManageBusy(true)
        setManageFailed(false)
        try {
            const next = await updateSharedConversation(connection, conversationId, {
                revision: conversation.revision,
                title,
            })
            setConversation(next)
            setRenameOpen(false)
            if (projectId !== null) {
                queryCache.invalidate(queryKeys.assistantConversations(projectId))
            }
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setManageFailed(true)
            void loadAll()
        } finally {
            setManageBusy(false)
        }
    }

    async function toggleArchive() {
        if (connection === null || conversation === null || manageBusy) return
        setManageBusy(true)
        setManageFailed(false)
        try {
            const next = await setSharedConversationState(
                connection,
                conversationId,
                conversation.revision,
                archived ? 'active' : 'archived'
            )
            setConversation(next)
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setManageFailed(true)
            void loadAll()
        } finally {
            setManageBusy(false)
        }
    }

    async function remove() {
        if (connection === null || conversation === null || manageBusy) return
        setManageBusy(true)
        setManageFailed(false)
        try {
            await deleteSharedConversation(connection, conversationId, conversation.revision)
            if (projectId !== null) {
                queryCache.invalidate(queryKeys.assistantConversations(projectId))
            }
            setDeleteOpen(false)
            onClose()
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setManageFailed(true)
            void loadAll()
        } finally {
            setManageBusy(false)
        }
    }

    const loadModels = useCallback(() => {
        if (connection === null) return
        setModels(null)
        void listAssistantModelChoices(connection)
            .then(result => setModels(result === null || result.length === 0 ? 'none' : result))
            .catch(() => setModels('failed'))
    }, [connection])
    useEffect(loadModels, [loadModels])

    const openModelSheet = useCallback(() => {
        setMenuOpen(false)
        setModelOpen(true)
        if (models === 'failed') loadModels()
    }, [models, loadModels])
    const choices = Array.isArray(models) ? (models as AssistantModelChoices) : []
    const modelName =
        choices
            .find(({ id }) => id === conversation?.connectionId)
            ?.models.find(({ id }) => id === conversation?.model)?.name ?? conversation?.model

    async function chooseModel(connectionId: string, model: string) {
        if (connection === null || conversation === null || manageBusy) return
        setManageBusy(true)
        setManageFailed(false)
        try {
            const next = await updateSharedConversation(connection, conversationId, {
                revision: conversation.revision,
                connectionId,
                model,
            })
            setConversation(next)
            setModelOpen(false)
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setManageFailed(true)
            void loadAll()
        } finally {
            setManageBusy(false)
        }
    }

    const openMentionSheet = useCallback(() => {
        setMentionOpen(true)
        if (connection === null || people !== null) return
        void listSharedMentionCandidates(connection, conversationId)
            .then(result => setPeople(result))
            .catch(() => setPeople([]))
    }, [connection, conversationId, people])

    function mention(person: SharedPersonReference) {
        setDraft(current => {
            const base = current.replace(/\s+$/u, '')
            return `${base}${base.length > 0 ? ' ' : ''}@${person.name} `
        })
        setMentionRefs(current =>
            current.some(entry => entry.id === person.id) ? current : [...current, person]
        )
        setMentionOpen(false)
    }

    function openBlockPublication(blockProjectId: string, publicationId: string) {
        openPublication(blockProjectId, publicationId)
    }

    function openBlockPost(postProjectId: string, postId: string) {
        router.push({
            pathname: '/compose',
            params: { postId, projectId: postProjectId },
        })
    }

    const title = conversation?.title ?? t('assistant_title')
    const showMenu = canManage || canDelete

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'bottom', 'left', 'right']}>
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                }}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('common_close')}
                    onPress={onClose}
                    hitSlop={6}
                    style={({ pressed }) => ({
                        width: 48,
                        height: 48,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: RADIUS_SM,
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <SolarIcon
                        name={rtl ? 'chevronRight' : 'chevronLeft'}
                        color={theme.ink}
                        size={24}
                    />
                </Pressable>
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                        accessibilityRole="header"
                        numberOfLines={1}
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 17,
                            ...contentTextStyle(title),
                        }}>
                        {title}
                    </Text>
                    {conversation !== null ? (
                        <Pressable
                            accessibilityRole={canManage ? 'button' : undefined}
                            accessibilityLabel={t('shared_change_model')}
                            disabled={!canManage}
                            onPress={openModelSheet}
                            hitSlop={6}>
                            <Text
                                numberOfLines={1}
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 12,
                                    ...contentTextStyle(modelName ?? ''),
                                }}>
                                {modelName}
                            </Text>
                        </Pressable>
                    ) : null}
                </View>
                {showMenu ? (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('assistant_title')}
                        onPress={openMenu}
                        hitSlop={6}
                        style={({ pressed }) => ({
                            width: 48,
                            height: 48,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: RADIUS_SM,
                            opacity: pressed ? 0.6 : 1,
                        })}>
                        <SolarIcon name="dots" color={theme.ink} size={22} />
                    </Pressable>
                ) : null}
            </View>

            {block !== null ? (
                <EmptyState
                    icon="chat"
                    title={t(
                        block === 'shared_off'
                            ? 'assistant_shared_off_title'
                            : 'assistant_not_configured_title'
                    )}
                    description={t(
                        block === 'shared_off'
                            ? 'assistant_shared_off_body'
                            : 'assistant_not_configured_body'
                    )}
                />
            ) : !loaded ? (
                <View style={{ paddingHorizontal: 16, paddingTop: 24 }}>
                    <LoadingRow label={t('common_loading')} />
                </View>
            ) : loadFailed ? (
                <View style={{ paddingHorizontal: 16, paddingTop: 16 }}>
                    <ErrorBanner
                        message={t('assistant_load_failed')}
                        onRetry={() => void loadAll()}
                    />
                </View>
            ) : (
                <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                    <FlatList
                        ref={listRef}
                        data={messages}
                        keyExtractor={message => message.id}
                        contentContainerStyle={{
                            paddingHorizontal: 16,
                            paddingTop: 12,
                            paddingBottom: 16,
                            gap: 16,
                        }}
                        keyboardShouldPersistTaps="handled"
                        onScroll={event => {
                            const { contentOffset, contentSize, layoutMeasurement } =
                                event.nativeEvent
                            const distance =
                                contentSize.height - (contentOffset.y + layoutMeasurement.height)
                            stickRef.current = distance < 120
                        }}
                        onContentSizeChange={() => {
                            if (stickRef.current) {
                                listRef.current?.scrollToEnd({ animated: false })
                            }
                        }}
                        renderItem={({ item: message }) => (
                            <View
                                style={{
                                    alignSelf: message.role === 'user' ? 'flex-end' : 'flex-start',
                                    maxWidth: '88%',
                                    gap: 2,
                                }}>
                                <Text
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 12,
                                        ...contentTextStyle(
                                            messageAuthorLabel(message, t('assistant_title'))
                                        ),
                                    }}>
                                    {messageAuthorLabel(message, t('assistant_title'))}
                                </Text>
                                <Text
                                    selectable
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 15,
                                        lineHeight: 21,
                                        backgroundColor:
                                            message.role === 'user'
                                                ? theme.recessed
                                                : 'transparent',
                                        borderRadius: RADIUS_SM,
                                        paddingHorizontal: message.role === 'user' ? 12 : 0,
                                        paddingVertical: message.role === 'user' ? 8 : 0,
                                        overflow: 'hidden',
                                        ...contentTextStyle(message.content),
                                    }}>
                                    {message.role === 'user'
                                        ? displayAssistantReferences(message.content)
                                        : message.content}
                                </Text>
                                {message.role === 'assistant' ? (
                                    <AssistantBlocks
                                        blocks={parseAssistantBlocks(message.blocks)}
                                        onChooseOption={
                                            busy ? undefined : option => void sendText(option)
                                        }
                                        onOpenPublication={openBlockPublication}
                                        onOpenPost={openBlockPost}
                                        onOpenPerformance={() => router.push('/performance')}
                                    />
                                ) : null}
                                {message.incomplete ? (
                                    <Text
                                        style={{
                                            color: theme.muted,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 12,
                                        }}>
                                        {t('assistant_incomplete')}
                                    </Text>
                                ) : null}
                            </View>
                        )}
                        ListFooterComponent={
                            <View style={{ gap: 10 }}>
                                {busy ? (
                                    <View style={{ paddingTop: 4 }}>
                                        <LoadingRow
                                            label={
                                                waited < 10
                                                    ? t('assistant_waiting')
                                                    : `${t('assistant_waiting')} (${formatLocaleNumber(locale, waited)} s)`
                                            }
                                        />
                                    </View>
                                ) : null}
                                {silent === undefined ? null : (
                                    <View style={{ gap: 8 }}>
                                        <ErrorBanner
                                            message={say('assistant_model_unavailable_error')}
                                            onRetry={() => void sendText(silent.content)}
                                        />
                                        {canManage ? (
                                            <ActionButton
                                                variant="secondary"
                                                label={t('shared_change_model')}
                                                onPress={openModelSheet}
                                            />
                                        ) : null}
                                    </View>
                                )}
                                {approvals.map(approval => (
                                    <AssistantApproval
                                        key={approval.callId}
                                        approval={approval}
                                        deciding={approvalBusy === approval.callId}
                                        failed={approvalFailed === approval.callId}
                                        onDecide={decision => void decide(approval, decision)}
                                    />
                                ))}
                            </View>
                        }
                    />

                    {archived ? (
                        <Text
                            style={{
                                paddingHorizontal: 16,
                                paddingBottom: 8,
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                            }}>
                            {t('shared_archived')}
                        </Text>
                    ) : null}

                    {sendFailed ? (
                        <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
                            <ErrorBanner message={t('assistant_send_failed')} />
                        </View>
                    ) : null}

                    {archived ? null : (
                        <View
                            style={{
                                flexDirection: 'row',
                                alignItems: 'flex-end',
                                gap: 10,
                                paddingHorizontal: 16,
                                paddingTop: 8,
                                paddingBottom: 12,
                                borderTopWidth: 1,
                                borderTopColor: theme.border,
                                backgroundColor: theme.background,
                            }}>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('shared_mention_people')}
                                onPress={openMentionSheet}
                                hitSlop={6}
                                style={({ pressed }) => ({
                                    width: 40,
                                    height: 40,
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    borderRadius: RADIUS_SM,
                                    opacity: pressed ? 0.6 : 1,
                                })}>
                                <SolarIcon name="user" color={theme.muted} size={20} />
                            </Pressable>
                            <TextInput
                                accessibilityLabel={t('assistant_title')}
                                value={draft}
                                onChangeText={setDraft}
                                placeholder={t('assistant_message_placeholder')}
                                placeholderTextColor={theme.muted}
                                multiline
                                editable={!sending}
                                returnKeyType="send"
                                onSubmitEditing={() => void send()}
                                style={{
                                    flex: 1,
                                    color: theme.ink,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 15,
                                    backgroundColor: theme.recessed,
                                    borderRadius: RADIUS_SM,
                                    paddingHorizontal: 12,
                                    paddingVertical: 10,
                                    maxHeight: 120,
                                    textAlignVertical: 'top',
                                    ...contentTextStyle(draft.length > 0 ? draft : ''),
                                }}
                            />
                            {busy ? (
                                <ActionButton
                                    label={t('assistant_stop')}
                                    variant="secondary"
                                    loading={stopping}
                                    disabled={stopping}
                                    onPress={() => void stop()}
                                />
                            ) : (
                                <ActionButton
                                    label={sending ? t('common_loading') : t('assistant_send')}
                                    loading={sending}
                                    disabled={sending || draft.trim().length === 0}
                                    onPress={() => void send()}
                                />
                            )}
                        </View>
                    )}
                </KeyboardAvoidingView>
            )}

            <BottomSheet visible={menuOpen} onClose={() => setMenuOpen(false)}>
                {canManage ? (
                    <SheetRow
                        label={t('assistant_rename')}
                        onPress={() => {
                            setRenameDraft(title)
                            setMenuOpen(false)
                            setRenameOpen(true)
                        }}
                    />
                ) : null}
                {canManage ? (
                    <SheetRow label={t('shared_change_model')} onPress={openModelSheet} />
                ) : null}
                {canManage ? (
                    <SheetRow
                        label={archived ? t('common_restore') : t('shared_archive')}
                        onPress={() => {
                            setMenuOpen(false)
                            void toggleArchive()
                        }}
                    />
                ) : null}
                {canDelete ? (
                    <SheetRow
                        label={t('assistant_delete_conversation')}
                        destructive
                        onPress={() => {
                            setMenuOpen(false)
                            setDeleteOpen(true)
                        }}
                    />
                ) : null}
                {manageFailed ? <ManageFailure /> : null}
            </BottomSheet>

            <BottomSheet
                visible={renameOpen}
                onClose={() => setRenameOpen(false)}
                title={t('assistant_rename')}>
                <TextInput
                    accessibilityLabel={t('assistant_rename')}
                    value={renameDraft}
                    onChangeText={setRenameDraft}
                    maxLength={200}
                    autoFocus
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 16,
                        backgroundColor: theme.recessed,
                        borderRadius: RADIUS_SM,
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        ...contentTextStyle(renameDraft),
                    }}
                />
                {manageFailed ? <ManageFailure /> : null}
                <ActionButton
                    label={t('common_save')}
                    loading={manageBusy}
                    disabled={manageBusy || renameDraft.trim().length === 0}
                    onPress={() => void rename()}
                />
                <ActionButton
                    label={t('common_cancel')}
                    variant="secondary"
                    onPress={() => setRenameOpen(false)}
                />
            </BottomSheet>

            <BottomSheet
                visible={deleteOpen}
                onClose={() => setDeleteOpen(false)}
                title={t('assistant_delete_conversation')}>
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                        lineHeight: 20,
                    }}>
                    {fillPlaceholders(t('shared_delete_description'), { title })}
                </Text>
                {manageFailed ? <ManageFailure /> : null}
                <ActionButton
                    label={t('common_delete')}
                    variant="destructive"
                    loading={manageBusy}
                    disabled={manageBusy}
                    onPress={() => void remove()}
                />
                <ActionButton
                    label={t('common_cancel')}
                    variant="secondary"
                    onPress={() => setDeleteOpen(false)}
                />
            </BottomSheet>

            <BottomSheet
                visible={modelOpen}
                onClose={() => setModelOpen(false)}
                title={t('shared_change_model')}>
                {models === null ? <LoadingRow label={t('common_loading')} /> : null}
                {models === 'failed' ? (
                    <ErrorBanner message={t('api_request_failed')} onRetry={loadModels} />
                ) : null}
                {models === 'none' ? (
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                        }}>
                        {t('assistant_not_configured_title')}
                    </Text>
                ) : null}
                {choices.map(choice => (
                    <View key={choice.id} style={{ gap: 4 }}>
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(500, locale),
                                fontSize: 12,
                            }}>
                            {choice.label}
                        </Text>
                        {choice.models.map(model => {
                            const current =
                                conversation?.connectionId === choice.id &&
                                conversation.model === model.id
                            return (
                                <Pressable
                                    key={`${choice.id}-${model.id}`}
                                    accessibilityRole="button"
                                    accessibilityLabel={model.name ?? model.id}
                                    disabled={manageBusy}
                                    onPress={() => void chooseModel(choice.id, model.id)}
                                    style={({ pressed }) => ({
                                        paddingVertical: 10,
                                        opacity: pressed ? 0.6 : 1,
                                    })}>
                                    <Text
                                        style={{
                                            color: current ? theme.action : theme.ink,
                                            fontFamily: fontFor(current ? 600 : 400, locale),
                                            fontSize: 15,
                                            ...contentTextStyle(model.name ?? model.id),
                                        }}>
                                        {model.name ?? model.id}
                                    </Text>
                                </Pressable>
                            )
                        })}
                    </View>
                ))}
                {manageFailed ? <ManageFailure /> : null}
            </BottomSheet>

            <BottomSheet
                visible={mentionOpen}
                onClose={() => setMentionOpen(false)}
                title={t('shared_mention_people')}>
                {people === null ? <LoadingRow label={t('common_loading')} /> : null}
                {people?.length === 0 ? (
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                            ...contentTextStyle(t('shared_mention_empty')),
                        }}>
                        {t('shared_mention_empty')}
                    </Text>
                ) : null}
                {(people ?? []).map(person => (
                    <Pressable
                        key={person.id}
                        accessibilityRole="button"
                        accessibilityLabel={person.name}
                        onPress={() => mention(person)}
                        style={({ pressed }) => ({
                            paddingVertical: 10,
                            opacity: pressed ? 0.6 : 1,
                        })}>
                        <Text
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(400, locale),
                                fontSize: 15,
                                ...contentTextStyle(person.name),
                            }}>
                            {person.name}
                        </Text>
                    </Pressable>
                ))}
            </BottomSheet>
        </SafeAreaView>
    )
}

function SheetRow({
    label,
    onPress,
    destructive = false,
}: {
    readonly label: string
    readonly onPress: () => void
    readonly destructive?: boolean
}) {
    const { theme, locale } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={onPress}
            style={({ pressed }) => ({
                paddingVertical: 12,
                opacity: pressed ? 0.6 : 1,
            })}>
            <Text
                style={{
                    color: destructive ? theme.danger : theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 16,
                    ...contentTextStyle(label),
                }}>
                {label}
            </Text>
        </Pressable>
    )
}

function ManageFailure() {
    const { t, theme, locale } = useApp()
    return (
        <Text style={{ color: theme.danger, fontFamily: fontFor(400, locale), fontSize: 12 }}>
            {t('pub_action_failed')}
        </Text>
    )
}
