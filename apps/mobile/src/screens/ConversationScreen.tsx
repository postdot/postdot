import { displayAssistantReferences } from '@postdot/core'
import { modelLabel, type AssistantPickerConnection } from '@postdot/core/assistant-models'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, FlatList, Pressable, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { SafeAreaView } from 'react-native-safe-area-context'

import { AssistantApproval } from '../components/assistant-approval'
import { AssistantBlocks } from '../components/assistant-blocks'
import { Composer } from '../components/assistant/Composer'
import { Markdown } from '../components/assistant/Markdown'
import { ModelPage, ModelPick } from '../components/assistant/ModelPage'
import { useDictation } from '../components/assistant/use-dictation'
import { useScopeChoice, useScopeName } from '../components/assistant/use-scope-choice'
import { SolarIcon } from '../components/Icon'
import { ActionButton } from '../components/primitives/ActionButton'
import { Menu } from '../components/primitives/Menu'
import type { MenuProps } from '../components/primitives/menu-types'
import { showToast } from '../components/Toast'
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
    readInstallationAccess,
} from '../lib/api'
import { askBefore, askName } from '../lib/ask'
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
    type SharedConversationScope,
} from '../lib/assistant'
import { parseAssistantBlocks } from '../lib/assistant-blocks'
import { readChatStatus, type ModelChoice } from '../lib/assistant-chat'
import { streamSharedEvents } from '../lib/assistant-stream'
import { accountOf } from '../lib/connection'
import { sameScope, scopeBody, scopeWords } from '../lib/conversation-scope'
import { formatLocaleNumber } from '../lib/dates'
import { replyRandomByte, replyRequestId } from '../lib/inbox'
import { formatList } from '../lib/list-format'
import { invalidateProjectQueries, queryCache, queryKeys } from '../lib/query-cache'
import { messageDraftStore, useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

const POLL_MS = 2500
const STREAM_RETRY_MS = 5000

/**
 * One shared conversation: committed messages behind a durable cursor, live
 * turn state from the event stream (polling stays the fallback), a composer
 * that sends or stops the live turn, people mentions, the page of the models and the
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
    const [participants, setParticipants] = useState<readonly string[]>([])
    const [loaded, setLoaded] = useState(false)
    const [loadFailed, setLoadFailed] = useState(false)
    const [block, setBlock] = useState<AssistantBlockKind | null>(null)
    const [draft, setDraft] = useState('')
    const [sending, setSending] = useState(false)
    // Unsent words kept on the device, text only, at the post composer's
    // pace; sending clears them. Nothing is saved until the kept words had
    // their chance to come back.
    const draftReadyRef = useRef(false)
    useEffect(() => {
        if (connection === null) return
        const scope = { account: accountOf(connection), conversation: `shared:${conversationId}` }
        void messageDraftStore
            .load(scope)
            .then(text => {
                draftReadyRef.current = true
                if (text !== null) setDraft(current => (current === '' ? text : current))
            })
            .catch(() => {
                draftReadyRef.current = true
            })
    }, [connection, conversationId])
    useEffect(() => {
        if (connection === null || !draftReadyRef.current) return
        messageDraftStore.saveDebounced(
            { account: accountOf(connection), conversation: `shared:${conversationId}` },
            draft
        )
    }, [draft, connection, conversationId])
    useEffect(() => {
        const subscription = AppState.addEventListener('change', state => {
            if (state !== 'active') void messageDraftStore.flush().catch(() => undefined)
        })
        return () => subscription.remove()
    }, [])
    const [sendFailed, setSendFailed] = useState(false)
    const [stopping, setStopping] = useState(false)
    const [approvalBusy, setApprovalBusy] = useState<string | null>(null)
    const [approvalFailed, setApprovalFailed] = useState<string | null>(null)
    const [modelOpen, setModelOpen] = useState(false)
    const [models, setModels] = useState<
        readonly AssistantPickerConnection[] | 'failed' | 'none' | null
    >(null)
    const [people, setPeople] = useState<readonly SharedPersonReference[] | null>(null)
    const [mentionRefs, setMentionRefs] = useState<readonly SharedPersonReference[]>([])
    const [manageBusy, setManageBusy] = useState(false)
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
            setParticipants(detail.participants)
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
        if (connection !== null)
            void messageDraftStore
                .clear({
                    account: accountOf(connection),
                    conversation: `shared:${conversationId}`,
                })
                .catch(() => undefined)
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

    async function rename(title: string) {
        if (connection === null || conversation === null || manageBusy) return
        setManageBusy(true)
        try {
            const next = await updateSharedConversation(connection, conversationId, {
                revision: conversation.revision,
                title,
            })
            setConversation(next)
            if (projectId !== null) {
                queryCache.invalidate(queryKeys.assistantConversations(projectId))
            }
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            showToast(t('pub_action_failed'))
            void loadAll()
        } finally {
            setManageBusy(false)
        }
    }

    async function toggleArchive() {
        if (connection === null || conversation === null || manageBusy) return
        setManageBusy(true)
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
            showToast(t('pub_action_failed'))
            void loadAll()
        } finally {
            setManageBusy(false)
        }
    }

    async function remove() {
        if (connection === null || conversation === null || manageBusy) return
        setManageBusy(true)
        try {
            await deleteSharedConversation(connection, conversationId, conversation.revision)
            if (projectId !== null) {
                queryCache.invalidate(queryKeys.assistantConversations(projectId))
            }
            onClose()
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            showToast(t('pub_action_failed'))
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

    const openModels = useCallback(() => {
        if (Array.isArray(models)) return setModelOpen(true)
        if (models === 'failed') loadModels()
        showToast(models === 'none' ? t('assistant_not_configured_title') : t('common_loading'))
    }, [models, loadModels, t])
    const choices = models === null || typeof models === 'string' ? [] : models
    const provider = choices.find(({ id }) => id === conversation?.connectionId)
    const known = provider?.models.find(({ id }) => id === conversation?.model)
    const modelName = provider && known ? modelLabel(known, provider.provider) : conversation?.model

    async function chooseModel(choice: Partial<ModelChoice>) {
        if (connection === null || conversation === null || manageBusy) return
        setManageBusy(true)
        // It shows at once: the page of the models stays open.
        setConversation({ ...conversation, ...choice })
        try {
            const next = await updateSharedConversation(connection, conversationId, {
                revision: conversation.revision,
                ...choice,
            })
            setConversation(next)
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            showToast(t('pub_action_failed'))
            void loadAll()
        } finally {
            setManageBusy(false)
        }
    }

    useEffect(() => {
        if (connection === null) return
        let live = true
        listSharedMentionCandidates(connection, conversationId).then(
            found => live && setPeople(found),
            () => live && setPeople([])
        )
        return () => {
            live = false
        }
    }, [connection, conversationId])

    function mention(person: SharedPersonReference) {
        setDraft(current => {
            const base = current.replace(/\s+$/u, '')
            return `${base}${base.length > 0 ? ' ' : ''}@${person.name} `
        })
        setMentionRefs(current =>
            current.some(entry => entry.id === person.id) ? current : [...current, person]
        )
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

    // The key that ends a recording becomes the one that sends: a second tap on it would send
    // words nobody has read yet.
    const dictatedAt = useRef(0)
    const chat = useCachedQuery(connection === null ? null : queryKeys.chatStatus(), () =>
        readChatStatus(connection!)
    )
    const access = useCachedQuery(connection === null ? null : queryKeys.access(), signal =>
        readInstallationAccess(connection!, signal)
    )
    const dictation = useDictation({
        connection,
        maxSeconds: chat.data?.transcription?.maxSeconds ?? 60,
        onText: said => {
            setDraft(current => (current.trim() === '' ? said : `${current.trimEnd()} ${said}`))
            dictatedAt.current = Date.now()
        },
        onProblem: kind =>
            showToast(
                kind === 'refused'
                    ? say('assistant_microphone_refused')
                    : kind === 'silent'
                      ? say('assistant_dictation_no_speech')
                      : say('assistant_dictation_failed')
            ),
    })

    async function changeScope(scope: SharedConversationScope) {
        if (connection === null || conversation === null || manageBusy) return
        setManageBusy(true)
        try {
            const next = await updateSharedConversation(connection, conversationId, {
                revision: conversation.revision,
                ...(scope.kind === 'private' ? { private: true } : scopeBody(scope)),
            })
            setConversation(next)
            if (projectId !== null) {
                queryCache.invalidate(queryKeys.assistantConversations(projectId))
            }
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            showToast(say('shared_action_failed'))
            void loadAll()
        } finally {
            setManageBusy(false)
        }
    }
    // Readers can be taken away and never given back, so the change is asked first.
    const askScope = (scope: SharedConversationScope) => {
        if (conversation === null || sameScope(conversation.scope, scope)) return
        const words = scopeWords[scope.kind]
        askBefore(
            {
                title: nameOf(scope),
                detail: [
                    say(words.readers),
                    scope.kind === 'private'
                        ? say('shared_private_stays_private')
                        : say('shared_audience_intersection'),
                ].join('\n\n'),
                yes: t('common_save'),
                no: t('common_cancel'),
            },
            () => void changeScope(scope)
        )
    }
    const nameOf = useScopeName()
    const current = conversation?.scope ?? null
    const scopes = useScopeChoice({
        projectId:
            current === null || current.kind === 'private' || current.kind === 'cross_project'
                ? projectId
                : current.projectId,
        current,
        submit: t('common_save'),
        onChoose: askScope,
    })

    const title = conversation?.title ?? t('assistant_title')
    const showMenu = canManage || canDelete
    const menu: MenuProps['groups'] = [
        canManage
            ? [
                  {
                      id: 'rename',
                      icon: 'pen',
                      label: t('assistant_rename'),
                      onPress: () =>
                          askName(
                              {
                                  title: t('assistant_rename'),
                                  value: title,
                                  maxLength: 200,
                                  yes: t('common_save'),
                                  no: t('common_cancel'),
                              },
                              typed => void rename(typed)
                          ),
                  },
                  {
                      id: 'model',
                      icon: 'cpu',
                      label: t('shared_change_model'),
                      onPress: openModels,
                  },
                  // A private conversation stays private: there is nothing to choose.
                  ...(current === null || current.kind === 'private'
                      ? []
                      : [
                            {
                                id: 'scope',
                                icon: 'key' as const,
                                label: say('shared_scope_label'),
                                items: [
                                    ...scopes.items,
                                    {
                                        id: 'scope-private',
                                        icon: 'lock' as const,
                                        label: say('shared_scope_private'),
                                        onPress: () => askScope({ kind: 'private' }),
                                    },
                                ],
                            },
                        ]),
                  {
                      id: 'archive',
                      icon: archived ? 'restart' : 'folder',
                      label: archived ? t('common_restore') : t('shared_archive'),
                      onPress: () => void toggleArchive(),
                  },
              ]
            : [],
        canDelete
            ? [
                  {
                      id: 'delete',
                      icon: 'trash',
                      destructive: true,
                      label: t('common_delete'),
                      onPress: () =>
                          askBefore(
                              {
                                  title: t('assistant_delete_conversation'),
                                  detail: fillPlaceholders(t('shared_delete_description'), {
                                      title,
                                  }),
                                  yes: t('common_delete'),
                                  no: t('common_cancel'),
                              },
                              () => void remove()
                          ),
                  },
              ]
            : [],
    ]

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
                        borderRadius: RADIUS,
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
                            alignSelf: 'flex-start',
                            ...contentTextStyle(title),
                        }}>
                        {title}
                    </Text>
                    {conversation !== null ? (
                        <Text
                            numberOfLines={1}
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 12,
                                ...contentTextStyle(modelName ?? ''),
                            }}>
                            {formatList(locale, [
                                // In the block of the message for who can change it.
                                ...(modelName === undefined || (canManage && !archived)
                                    ? []
                                    : [modelName]),
                                nameOf(conversation.scope),
                            ])}
                        </Text>
                    ) : null}
                    {participants.length === 0 ? null : (
                        <Text
                            numberOfLines={1}
                            accessibilityLabel={`${say('shared_participants')}: ${formatList(locale, participants)}`}
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 12,
                                ...contentTextStyle(participants[0]!),
                            }}>
                            {formatList(locale, participants)}
                        </Text>
                    )}
                </View>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('assistant_new')}
                    onPress={() => router.push('/assistant')}
                    style={({ pressed }) => ({
                        width: 48,
                        height: 48,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: RADIUS,
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <SolarIcon name="pen" color={theme.ink} size={22} />
                </Pressable>
                {showMenu ? (
                    <Menu
                        label={t('assistant_title')}
                        groups={menu}
                        style={{
                            width: 48,
                            height: 48,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: RADIUS,
                        }}>
                        <SolarIcon name="dots" color={theme.ink} size={22} />
                    </Menu>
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
                                    alignSelf: message.role === 'user' ? 'flex-end' : 'stretch',
                                    maxWidth: message.role === 'user' ? '88%' : '100%',
                                    gap: 4,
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
                                {message.role === 'user' ? (
                                    <Text
                                        selectable
                                        style={{
                                            color: theme.ink,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 16,
                                            lineHeight: 23,
                                            backgroundColor: theme.recessed,
                                            borderRadius: RADIUS,
                                            paddingHorizontal: 14,
                                            paddingVertical: 10,
                                            overflow: 'hidden',
                                            ...contentTextStyle(message.content),
                                        }}>
                                        {displayAssistantReferences(message.content)}
                                    </Text>
                                ) : (
                                    <Markdown text={message.content} />
                                )}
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
                                                onPress={openModels}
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
                        <Composer
                            value={draft}
                            onChangeText={setDraft}
                            {...(canManage && conversation !== null
                                ? {
                                      model: full => (
                                          <ModelPick
                                              connection={provider}
                                              model={conversation.model}
                                              name={modelName ?? conversation.model}
                                              reasoningLevel={
                                                  conversation.reasoningLevel as ModelChoice['reasoningLevel']
                                              }
                                              full={full}
                                              disabled={busy}
                                              onPress={openModels}
                                          />
                                      ),
                                  }
                                : {})}
                            placeholder={t('assistant_message_placeholder')}
                            running={busy}
                            sending={sending}
                            stopping={stopping}
                            canSend={draft.trim() !== ''}
                            dictation={chat.data?.transcription === undefined ? null : dictation}
                            attachLabel={t('shared_mention_people')}
                            attach={[
                                (people ?? []).map(person => ({
                                    id: person.id,
                                    label: person.name,
                                    onPress: () => mention(person),
                                })),
                            ]}
                            onSend={() => {
                                if (Date.now() - dictatedAt.current > 800) void send()
                            }}
                            onStop={() => void stop()}
                        />
                    )}
                </KeyboardAvoidingView>
            )}

            <ModelPage
                visible={modelOpen && choices.length > 0}
                connections={choices}
                chosen={
                    conversation === null
                        ? null
                        : {
                              connectionId: conversation.connectionId,
                              model: conversation.model,
                              reasoningLevel:
                                  conversation.reasoningLevel as ModelChoice['reasoningLevel'],
                          }
                }
                {...(access.data?.isAdmin === true
                    ? { onManage: () => router.push('/assistant/settings') }
                    : {})}
                onClose={() => setModelOpen(false)}
                onChoose={next => void chooseModel({ ...next, reasoningLevel: null })}
                onChooseReasoning={reasoningLevel => void chooseModel({ reasoningLevel })}
            />
            {scopes.sheet}
        </SafeAreaView>
    )
}
