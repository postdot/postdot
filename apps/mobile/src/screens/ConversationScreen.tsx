import { useCallback, useEffect, useRef, useState } from 'react'
import {
    FlatList,
    KeyboardAvoidingView,
    Platform,
    Pressable,
    Text,
    TextInput,
    View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { AssistantBlocks } from '../components/assistant-blocks'
import { SolarIcon } from '../components/Icon'
import { ActionButton } from '../components/primitives/ActionButton'
import { EmptyState, ErrorBanner, LoadingRow } from '../components/ui'
import {
    getSharedConversation,
    getSharedStatus,
    isAuthenticationError,
    listSharedMessages,
    sendSharedMessage,
    stopSharedTurn,
} from '../lib/api'
import {
    assistantBlockKind,
    historyCursor,
    mergeSharedMessages,
    messageAuthorLabel,
    stopPosition,
    turnIsBusy,
    waitingApprovals,
    type AssistantBlockKind,
    type SharedConversation,
    type SharedMessage,
    type SharedTurnStatus,
} from '../lib/assistant'
import { parseAssistantBlocks } from '../lib/assistant-blocks'
import { replyRandomByte, replyRequestId } from '../lib/inbox'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'

const POLL_MS = 2500

/**
 * One shared conversation: committed messages behind a durable cursor,
 * answers polled as the Studio fallback does (the live event stream is a
 * browser read), a composer that sends or stops the live turn. Approval
 * cards parked on a turn are decided in Studio, so the phone says one is
 * waiting instead of asking for a blind decision.
 */
export function ConversationScreen({
    conversationId,
    onClose,
}: {
    readonly conversationId: string
    readonly onClose: () => void
}) {
    const { t, client, theme, locale, rtl, expireSession } = useApp()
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
    const listRef = useRef<FlatList<SharedMessage>>(null)
    const stickRef = useRef(true)
    const cursorRef = useRef(0)
    const pendingRef = useRef<{ readonly sendId: string; readonly content: string } | null>(null)
    const clientRef = useRef(client)
    clientRef.current = client

    const poll = useCallback(async () => {
        const activeClient = clientRef.current
        if (activeClient === null) return
        try {
            const [nextStatus, nextMessages] = await Promise.all([
                getSharedStatus(activeClient, conversationId),
                listSharedMessages(activeClient, conversationId, cursorRef.current),
            ])
            setStatus(nextStatus)
            if (nextMessages.length > 0) {
                setMessages(current => mergeSharedMessages(current, nextMessages))
                cursorRef.current = historyCursor(
                    mergeSharedMessages([], nextMessages),
                    cursorRef.current
                )
            }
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

    const busy = turnIsBusy(status)
    const approvals = waitingApprovals(status)

    async function send() {
        const content = draft.trim()
        if (content.length === 0) return
        setDraft('')
        await sendText(content)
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

    const title = conversation?.title ?? t('assistant_title')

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
                        <Text
                            numberOfLines={1}
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 12,
                                ...contentTextStyle(conversation.model),
                            }}>
                            {conversation.model}
                        </Text>
                    ) : null}
                </View>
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
                <KeyboardAvoidingView
                    style={{ flex: 1 }}
                    behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
                    <FlatList
                        ref={listRef}
                        data={messages}
                        keyExtractor={message => `${message.position}`}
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
                                    {message.content}
                                </Text>
                                {message.role === 'assistant' ? (
                                    <AssistantBlocks
                                        blocks={parseAssistantBlocks(message.blocks)}
                                        onChooseOption={
                                            busy ? undefined : option => void sendText(option)
                                        }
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
                            busy ? (
                                <View style={{ paddingTop: 4 }}>
                                    <LoadingRow label={t('assistant_waiting')} />
                                </View>
                            ) : null
                        }
                    />

                    {approvals.length > 0 ? (
                        <View
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 8,
                                paddingHorizontal: 16,
                                paddingBottom: 8,
                            }}>
                            <SolarIcon name="alert" color={theme.attention} size={18} />
                            <Text
                                style={{
                                    flex: 1,
                                    color: theme.attention,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 13,
                                }}>
                                {t('assistant_approval_waiting')}
                            </Text>
                        </View>
                    ) : null}

                    {sendFailed ? (
                        <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
                            <ErrorBanner message={t('assistant_send_failed')} />
                        </View>
                    ) : null}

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
                                ...contentTextStyle(
                                    draft.length > 0 ? draft : t('assistant_message_placeholder')
                                ),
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
                </KeyboardAvoidingView>
            )}
        </SafeAreaView>
    )
}
