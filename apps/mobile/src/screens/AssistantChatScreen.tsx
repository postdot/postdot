import { displayAssistantReferences, type AssistantReference } from '@postdot/core'
import {
    applyStreamFrame,
    assistantTranscriptRows,
    emptyState,
    isAssistantWorking,
    type PanelState,
    type TranscriptRow,
} from '@postdot/core/assistant-conversation'
import * as Clipboard from 'expo-clipboard'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FlatList, Pressable, ScrollView, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { SafeAreaView } from 'react-native-safe-area-context'

import { AssistantApproval } from '../components/assistant-approval'
import { AssistantBlocks } from '../components/assistant-blocks'
import { Composer } from '../components/assistant/Composer'
import { HistoryDrawer } from '../components/assistant/HistoryDrawer'
import { Markdown } from '../components/assistant/Markdown'
import { ModelSheet } from '../components/assistant/ModelSheet'
import { useDictation } from '../components/assistant/use-dictation'
import { PostdotLogo } from '../components/brand/PostdotLogo'
import { SolarIcon, type IconName } from '../components/Icon'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { showToast } from '../components/Toast'
import { EmptyState, ErrorBanner, LoadingRow } from '../components/ui'
import {
    isAuthenticationError,
    listChannels,
    listProjectSharedConversations,
    MobileApiError,
    uploadPickedMedia,
} from '../lib/api'
import {
    approvalCard,
    changeConversation,
    createConversation,
    decideAction,
    listConversations,
    messageWith,
    readChatStatus,
    sendMessage,
    stopAnswer,
    type ModelChoice,
} from '../lib/assistant-chat'
import { streamConversation } from '../lib/assistant-stream'
import { formatLocaleNumber } from '../lib/dates'
import { pickedMediaFile } from '../lib/media-attachments'
import { chooseFromPhone, takeWithCamera, type PhoneMedia } from '../lib/phone-media'
import { invalidateProjectQueries, queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SHEET, RADIUS_SM } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { MediaLibraryPickerSheet } from './MediaScreen'

const RETRY_MS = 1500
const NOTHING: readonly never[] = []
const SUGGESTIONS = [
    studioKey('assistant_suggest_week_label'),
    studioKey('assistant_suggest_attention_label'),
    studioKey('assistant_suggest_best_label'),
    studioKey('assistant_suggest_draft_label'),
]

/** Follows a conversation for as long as it is shown, across the drops of a phone's network. */
function useConversation(conversationId: string | null): PanelState {
    const { connection } = useApp()
    const [kept, setKept] = useState<{ id: string | undefined; state: PanelState }>({
        id: undefined,
        state: emptyState,
    })
    useEffect(() => {
        if (connection === null || conversationId === null) return
        const abort = new AbortController()
        let retry: ReturnType<typeof setTimeout> | undefined
        const follow = async () => {
            let replacing = true
            await streamConversation(connection, conversationId, abort.signal, frame => {
                const first = replacing
                replacing = false
                setKept(current => applyStreamFrame(current, conversationId, frame, first))
            }).catch(() => undefined)
            if (!abort.signal.aborted) retry = setTimeout(() => void follow(), RETRY_MS)
        }
        void follow()
        return () => {
            abort.abort()
            clearTimeout(retry)
        }
    }, [connection, conversationId])
    return kept.id === conversationId && conversationId !== null ? kept.state : emptyState
}

function Round({
    icon,
    label,
    onPress,
}: {
    readonly icon: IconName
    readonly label: string
    readonly onPress: () => void
}) {
    const { theme } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={onPress}
            style={({ pressed }) => ({
                width: 48,
                height: 48,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS_SM,
                opacity: pressed ? 0.6 : 1,
            })}>
            <SolarIcon name={icon} color={theme.ink} size={22} />
        </Pressable>
    )
}

/**
 * The assistant, as the person has it in Studio: it opens ready to be written to, with the
 * earlier conversations in a drawer, the model on top and everything that goes in a message in
 * one place at the bottom.
 */
export function AssistantChatScreen({ onClose }: { readonly onClose: () => void }) {
    const app = useApp()
    const { say, t, theme, locale, client, connection, projectId, expireSession } = app
    const router = useRouter()
    const [conversationId, setConversationId] = useState<string | null>(null)
    const [draft, setDraft] = useState('')
    const [attached, setAttached] = useState<readonly AssistantReference[]>([])
    const [sending, setSending] = useState(false)
    const [asked, setAsked] = useState<string | null>(null)
    const [stopping, setStopping] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    const [choice, setChoice] = useState<ModelChoice | null>(null)
    const [drawer, setDrawer] = useState(false)
    const [sheet, setSheet] = useState<'model' | 'attach' | 'library' | 'channels' | null>(null)
    const [uploading, setUploading] = useState(false)
    const [deciding, setDeciding] = useState<string | null>(null)
    const [undecided, setUndecided] = useState<string | null>(null)
    const list = useRef<FlatList<TranscriptRow>>(null)
    const atEnd = useRef(true)

    const status = useCachedQuery(queryKeys.chatStatus(), () => readChatStatus(connection!), {
        ttlMs: 60_000,
    })
    const usable = status.data?.enabled === true
    const chats = useCachedQuery(usable ? queryKeys.chats() : null, () =>
        listConversations(connection!)
    )
    const shared = useCachedQuery(
        projectId === null ? null : queryKeys.assistantConversations(projectId),
        signal => listProjectSharedConversations(client!, projectId!, signal)
    )
    const channels = useCachedQuery(
        projectId === null || sheet !== 'channels' ? null : queryKeys.channels(projectId),
        signal => listChannels(client!, projectId!, signal)
    )
    useEffect(() => {
        if (isAuthenticationError(status.error)) void expireSession()
    }, [status.error, expireSession])

    const state = useConversation(conversationId)
    const conversation = chats.data?.find(({ id }) => id === conversationId) ?? null
    const connections = status.data?.connections ?? NOTHING
    const model: ModelChoice | null =
        conversation !== null
            ? { connectionId: conversation.connectionId ?? '', model: conversation.model }
            : (choice ??
              (status.data?.model === undefined
                  ? null
                  : {
                        connectionId: status.data.defaultConnectionId ?? '',
                        model: status.data.model,
                    }))
    const modelName =
        connections
            .find(({ id }) => id === model?.connectionId)
            ?.models.find(({ id }) => id === model?.model)?.name ?? model?.model

    // The question shows at once, and leaves when the server shows it too.
    const lastQuestion = [...state.entries].reverse().find(({ role }) => role === 'user')?.text
    const waiting = asked !== null && lastQuestion !== asked
    const working = isAssistantWorking(state, waiting)
    const rows = useMemo(
        () =>
            assistantTranscriptRows(state.entries).filter(
                // What it thought and which tools it used is for Studio, where there is room.
                (row): row is Extract<TranscriptRow, { entry: unknown }> =>
                    'entry' in row &&
                    (row.entry.block !== undefined || row.entry.text.trim() !== '')
            ),
        [state.entries]
    )
    const started = conversationId !== null || waiting

    // An answer can have made or changed anything in the project, and named the conversation.
    const wasRunning = useRef(false)
    useEffect(() => {
        if (wasRunning.current && !state.running) {
            if (projectId !== null) invalidateProjectQueries(projectId)
            queryCache.invalidate(queryKeys.chats())
        }
        wasRunning.current = state.running
        if (state.running) setAsked(null)
    }, [state.running, projectId])

    const [seconds, setSeconds] = useState(0)
    useEffect(() => {
        setSeconds(0)
        if (!working) return
        const since = Date.now()
        const timer = setInterval(() => setSeconds(Math.round((Date.now() - since) / 1000)), 1000)
        return () => clearInterval(timer)
    }, [working])

    const fail = useCallback(
        (caught: unknown) => {
            if (isAuthenticationError(caught)) return void expireSession()
            setProblem(
                caught instanceof MobileApiError && caught.status === 429
                    ? say('assistant_busy')
                    : say('assistant_send_failed')
            )
        },
        [expireSession, say]
    )

    // The key that ends a recording becomes the one that sends: a second tap on it would send
    // words nobody has read yet.
    const dictatedAt = useRef(0)
    const dictation = useDictation({
        connection,
        maxSeconds: status.data?.transcription?.maxSeconds ?? 60,
        onText: text => {
            setDraft(now => (now.trim() === '' ? text : `${now.trimEnd()} ${text}`))
            dictatedAt.current = Date.now()
        },
        onProblem: kind =>
            setProblem(
                kind === 'refused'
                    ? say('assistant_microphone_refused')
                    : kind === 'silent'
                      ? say('assistant_dictation_no_speech')
                      : say('assistant_dictation_failed')
            ),
    })

    function open(id: string | null) {
        setConversationId(id)
        setDrawer(false)
        setProblem(null)
        setAsked(null)
        setChoice(null)
        setAttached([])
        atEnd.current = true
    }

    async function send(text: string, choiceEntryId?: string) {
        if (connection === null || projectId === null || sending || state.running) return
        if (text === '') return
        setProblem(null)
        setSending(true)
        setAsked(text)
        atEnd.current = true
        try {
            let id = conversationId
            if (id === null) {
                const created = await createConversation(connection, choice)
                id = created.id
                queryCache.set(queryKeys.chats(), [created, ...(chats.data ?? [])])
                setConversationId(id)
            }
            await sendMessage(connection, id, {
                text,
                projectId,
                ...(choiceEntryId === undefined ? {} : { choiceEntryId }),
            })
            if (choiceEntryId === undefined) {
                setDraft('')
                setAttached([])
            }
            queryCache.invalidate(queryKeys.chats())
        } catch (caught) {
            setAsked(null)
            fail(caught)
        } finally {
            setSending(false)
        }
    }

    async function stop() {
        if (connection === null || conversationId === null || stopping) return
        setStopping(true)
        await stopAnswer(connection, conversationId).catch(fail)
        setStopping(false)
    }

    async function decide(callId: string, allow: boolean) {
        if (connection === null || conversationId === null || deciding !== null) return
        setDeciding(callId)
        setUndecided(null)
        try {
            await decideAction(connection, conversationId, callId, allow)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setUndecided(callId)
        } finally {
            setDeciding(null)
        }
    }

    async function pickModel(next: ModelChoice) {
        setSheet(null)
        if (connection === null) return
        if (conversationId === null) return setChoice(next)
        try {
            await changeConversation(connection, conversationId, next)
            queryCache.invalidate(queryKeys.chats())
        } catch (caught) {
            fail(caught)
        }
    }

    const attach = (kind: AssistantReference['kind'], id: string, title: string) =>
        setAttached(now =>
            projectId === null || now.some(item => item.id === id)
                ? now
                : [...now, { kind, projectId, id, title }]
        )

    async function attachFromPhone(take: () => Promise<PhoneMedia>) {
        setSheet(null)
        if (client === null || connection === null || projectId === null) return
        const taken = await take()
        if (taken.kind === 'left') return
        if (taken.kind !== 'chosen') return setProblem(t('media_upload_failed'))
        setUploading(true)
        try {
            for (const asset of taken.assets) {
                const file = pickedMediaFile(asset)
                const { serverUrl, credentials } = connection
                const id = await uploadPickedMedia(serverUrl, client, credentials, projectId, file)
                attach('media', id, file.fileName)
            }
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setProblem(t('media_upload_failed'))
        } finally {
            setUploading(false)
        }
    }

    const written = messageWith(attached, draft)
    const elapsed = seconds < 5 ? '' : ` ${formatLocaleNumber(locale, seconds)} s`

    if (status.data !== undefined && !usable) {
        return (
            <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
                <View style={{ flexDirection: 'row', paddingHorizontal: 4 }}>
                    <Round icon="close" label={t('common_close')} onPress={onClose} />
                </View>
                <EmptyState
                    icon="chat"
                    title={
                        status.data.reason === 'not_configured'
                            ? t('assistant_not_configured_title')
                            : t('assistant_load_failed')
                    }
                    {...(status.data.reason === 'not_configured'
                        ? { description: t('assistant_not_configured_body') }
                        : {})}
                />
            </SafeAreaView>
        )
    }

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'bottom', 'left', 'right']}>
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 }}>
                <Round
                    icon="menu"
                    label={say('assistant_search_conversations')}
                    onPress={() => setDrawer(true)}
                />
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${t('shared_change_model')}, ${modelName ?? ''}`}
                    disabled={connections.length === 0 || state.running}
                    onPress={() => setSheet('model')}
                    style={({ pressed }) => ({
                        flex: 1,
                        minHeight: 48,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <Text
                        numberOfLines={1}
                        style={{
                            flexShrink: 1,
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 16,
                        }}>
                        {modelName ?? t('assistant_title')}
                    </Text>
                    {connections.length === 0 ? null : (
                        <SolarIcon name="chevronDown" color={theme.muted} size={16} />
                    )}
                </Pressable>
                {started ? (
                    <Round icon="pen" label={t('assistant_new')} onPress={() => open(null)} />
                ) : null}
                <Round icon="close" label={t('common_close')} onPress={onClose} />
            </View>

            <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                {!started ? (
                    <ScrollView
                        keyboardShouldPersistTaps="handled"
                        contentContainerStyle={{
                            flexGrow: 1,
                            justifyContent: 'center',
                            alignItems: 'center',
                            padding: 24,
                            gap: 20,
                        }}>
                        <PostdotLogo size={40} color={theme.ink} />
                        <Text
                            accessibilityRole="header"
                            style={{
                                maxWidth: 320,
                                textAlign: 'center',
                                color: theme.ink,
                                fontFamily: fontFor(600, locale),
                                fontSize: 22,
                                lineHeight: 30,
                            }}>
                            {say('assistant_empty')}
                        </Text>
                        {status.data === undefined && status.error !== null ? (
                            <ErrorBanner
                                message={t('assistant_load_failed')}
                                onRetry={() => void status.refresh()}
                            />
                        ) : null}
                    </ScrollView>
                ) : (
                    <FlatList
                        ref={list}
                        data={rows}
                        keyExtractor={row => ('entry' in row ? row.entry.id : '')}
                        keyboardShouldPersistTaps="handled"
                        contentContainerStyle={{ padding: 16, paddingTop: 8, gap: 20 }}
                        scrollEventThrottle={32}
                        onScroll={({ nativeEvent }) => {
                            const { contentOffset, contentSize, layoutMeasurement } = nativeEvent
                            atEnd.current =
                                contentSize.height - contentOffset.y - layoutMeasurement.height <
                                120
                        }}
                        onContentSizeChange={() => {
                            if (atEnd.current) list.current?.scrollToEnd({ animated: false })
                        }}
                        renderItem={({ item: row }) => {
                            if (!('entry' in row)) return null
                            const { entry } = row
                            if (entry.role === 'user') return <Question text={entry.text} />
                            return (
                                <View style={{ gap: 10 }}>
                                    {entry.text === '' || entry.block ? null : (
                                        <Markdown text={entry.text} />
                                    )}
                                    {entry.block ? (
                                        <AssistantBlocks
                                            blocks={[entry.block]}
                                            {...(working
                                                ? {}
                                                : {
                                                      onChooseOption: (option: string) =>
                                                          void send(option, entry.id),
                                                  })}
                                            onOpenPublication={app.openPublication}
                                            onOpenPost={(project, postId) =>
                                                router.push({
                                                    pathname: '/compose',
                                                    params: { postId, projectId: project },
                                                })
                                            }
                                            onOpenPerformance={() => router.push('/performance')}
                                        />
                                    ) : null}
                                    {entry.id === rows.at(-1)?.entry.id &&
                                    !working &&
                                    entry.role === 'assistant' &&
                                    entry.text !== '' ? (
                                        <Pressable
                                            accessibilityRole="button"
                                            accessibilityLabel={say('common_copy')}
                                            hitSlop={8}
                                            onPress={() => {
                                                void Clipboard.setStringAsync(entry.text).then(() =>
                                                    showToast(say('two_factor_copied'))
                                                )
                                            }}
                                            style={({ pressed }) => ({
                                                width: 32,
                                                height: 32,
                                                justifyContent: 'center',
                                                opacity: pressed ? 0.6 : 1,
                                            })}>
                                            <SolarIcon name="copy" color={theme.muted} size={18} />
                                        </Pressable>
                                    ) : null}
                                </View>
                            )
                        }}
                        ListFooterComponent={
                            <View style={{ gap: 16 }}>
                                {waiting ? <Question text={asked} /> : null}
                                {state.partial === '' ? null : <Markdown text={state.partial} />}
                                {working && state.partial === '' ? (
                                    <LoadingRow label={`${say('assistant_thinking')}${elapsed}`} />
                                ) : null}
                                {state.approvals.map(approval => (
                                    <AssistantApproval
                                        key={approval.callId}
                                        approval={approvalCard(approval)}
                                        deciding={deciding === approval.callId}
                                        failed={undecided === approval.callId}
                                        onDecide={decision =>
                                            void decide(approval.callId, decision === 'approve')
                                        }
                                    />
                                ))}
                                {state.failure !== null && !working ? (
                                    <View style={{ gap: 8 }}>
                                        <ErrorBanner
                                            message={say('assistant_model_unavailable_error')}
                                            {...(lastQuestion === undefined
                                                ? {}
                                                : { onRetry: () => void send(lastQuestion) })}
                                        />
                                        <ActionButton
                                            variant="secondary"
                                            label={t('shared_change_model')}
                                            onPress={() => setSheet('model')}
                                        />
                                    </View>
                                ) : null}
                            </View>
                        }
                    />
                )}

                {!started && draft === '' && usable ? (
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        keyboardShouldPersistTaps="handled"
                        accessibilityLabel={say('assistant_suggestions_label')}
                        style={{ flexGrow: 0 }}
                        contentContainerStyle={{
                            paddingHorizontal: 12,
                            paddingBottom: 10,
                            gap: 8,
                        }}>
                        {SUGGESTIONS.map(key => (
                            <Pressable
                                key={key}
                                accessibilityRole="button"
                                onPress={() => setDraft(say(key))}
                                style={({ pressed }) => ({
                                    width: 176,
                                    minHeight: 64,
                                    padding: 12,
                                    justifyContent: 'center',
                                    borderRadius: RADIUS_SHEET,
                                    borderCurve: 'continuous',
                                    backgroundColor: theme.recessed,
                                    opacity: pressed ? 0.7 : 1,
                                })}>
                                <Text
                                    numberOfLines={2}
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 14,
                                        lineHeight: 20,
                                    }}>
                                    {say(key)}
                                </Text>
                            </Pressable>
                        ))}
                    </ScrollView>
                ) : null}
                {problem === null ? null : (
                    <View style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
                        <ErrorBanner message={problem} />
                    </View>
                )}
                <Composer
                    value={draft}
                    onChangeText={setDraft}
                    placeholder={t('assistant_message_placeholder')}
                    running={state.running}
                    sending={sending}
                    stopping={stopping}
                    canSend={usable && written !== '' && !uploading}
                    dictation={status.data?.transcription === undefined ? null : dictation}
                    attachLabel={say('assistant_attach')}
                    onAttach={() => setSheet('attach')}
                    onSend={() => {
                        if (Date.now() - dictatedAt.current > 800) void send(written)
                    }}
                    onStop={() => void stop()}
                    attached={
                        attached.length === 0 && !uploading ? null : (
                            <ScrollView
                                horizontal
                                showsHorizontalScrollIndicator={false}
                                keyboardShouldPersistTaps="handled"
                                contentContainerStyle={{ gap: 6, padding: 4 }}>
                                {attached.map(item => (
                                    <Pressable
                                        key={item.id}
                                        accessibilityRole="button"
                                        accessibilityLabel={`${t('common_delete')}, ${item.title}`}
                                        onPress={() =>
                                            setAttached(now =>
                                                now.filter(({ id }) => id !== item.id)
                                            )
                                        }
                                        style={{
                                            maxWidth: 200,
                                            height: 36,
                                            flexDirection: 'row',
                                            alignItems: 'center',
                                            gap: 8,
                                            paddingHorizontal: 10,
                                            borderRadius: RADIUS_SM,
                                            backgroundColor: theme.recessed,
                                        }}>
                                        <SolarIcon
                                            name={item.kind === 'media' ? 'gallery' : 'plug'}
                                            color={theme.muted}
                                            size={16}
                                        />
                                        <Text
                                            numberOfLines={1}
                                            style={{
                                                flexShrink: 1,
                                                color: theme.ink,
                                                fontFamily: fontFor(500, locale),
                                                fontSize: 13,
                                            }}>
                                            {item.title}
                                        </Text>
                                        <SolarIcon name="close" color={theme.muted} size={14} />
                                    </Pressable>
                                ))}
                                {uploading ? <LoadingRow label={t('compose_uploading')} /> : null}
                            </ScrollView>
                        )
                    }
                />
            </KeyboardAvoidingView>

            <HistoryDrawer
                visible={drawer}
                conversations={chats.data}
                current={conversationId}
                sharedOffered={shared.data !== undefined}
                onClose={() => setDrawer(false)}
                onSelect={open}
                onNew={() => open(null)}
            />
            <ModelSheet
                visible={sheet === 'model'}
                connections={connections}
                chosen={model}
                onClose={() => setSheet(null)}
                onChoose={next => void pickModel(next)}
            />
            <BottomSheet
                visible={sheet === 'attach'}
                onClose={() => setSheet(null)}
                title={say('assistant_attach')}>
                <View>
                    {(
                        [
                            [
                                'camera',
                                say('media_webcam_title'),
                                () => attachFromPhone(takeWithCamera),
                            ],
                            ['upload', t('media_add'), () => attachFromPhone(chooseFromPhone)],
                            ['gallery', say('assistant_attach_library'), () => setSheet('library')],
                            [
                                'plug',
                                say('assistant_reference_channel'),
                                () => setSheet('channels'),
                            ],
                        ] as const
                    ).map(([icon, label, onPress]) => (
                        <SettingsRow
                            key={icon}
                            icon={<SolarIcon name={icon} color={theme.ink} size={24} />}
                            label={label}
                            showChevron={false}
                            onPress={() => void onPress()}
                        />
                    ))}
                </View>
            </BottomSheet>
            <MediaLibraryPickerSheet
                visible={sheet === 'library'}
                onClose={() => setSheet(null)}
                initialSelection={NOTHING}
                onConfirm={chosen => {
                    for (const { assetId, fileName } of chosen) attach('media', assetId, fileName)
                    setSheet(null)
                }}
            />
            <BottomSheet
                visible={sheet === 'channels'}
                onClose={() => setSheet(null)}
                title={say('assistant_reference_channel')}>
                <View>
                    {channels.data === undefined ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        channels.data.map(({ id, name }) => (
                            <SettingsRow
                                key={id}
                                label={name}
                                showChevron={false}
                                onPress={() => {
                                    attach('channel', id, name)
                                    setSheet(null)
                                }}
                            />
                        ))
                    )}
                </View>
            </BottomSheet>
        </SafeAreaView>
    )
}

function Question({ text }: { readonly text: string }) {
    const { theme, locale } = useApp()
    const words = displayAssistantReferences(text)
    return (
        <View
            style={{
                alignSelf: 'flex-end',
                maxWidth: '86%',
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderRadius: RADIUS_SHEET,
                borderCurve: 'continuous',
                backgroundColor: theme.recessed,
            }}>
            <Text
                selectable
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 16,
                    lineHeight: 23,
                    ...contentTextStyle(words),
                }}>
                {words}
            </Text>
        </View>
    )
}
