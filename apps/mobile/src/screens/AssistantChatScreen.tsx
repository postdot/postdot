import {
    displayAssistantReferences,
    type AssistantMemoryDecision,
    type AssistantReference,
} from '@postdot/core'
import { detectAssistantSlashQuery } from '@postdot/core/assistant-commands'
import {
    applyStreamFrame,
    assistantFailureKind,
    assistantProjectChanges,
    assistantTranscriptRows,
    emptyState,
    isAssistantWorking,
    type PanelState,
    type TranscriptRow,
} from '@postdot/core/assistant-conversation'
import { modelLabel } from '@postdot/core/assistant-models'
import * as Clipboard from 'expo-clipboard'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { FlatList, Pressable, ScrollView, Text, View, type TextInput } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { SafeAreaView } from 'react-native-safe-area-context'

import { AssistantApproval } from '../components/assistant-approval'
import { AssistantBlocks } from '../components/assistant-blocks'
import { Composer } from '../components/assistant/Composer'
import { CommandPanel, MentionPanel } from '../components/assistant/ComposerPanel'
import { Gesture } from '../components/assistant/Gesture'
import { HistoryDrawer } from '../components/assistant/HistoryDrawer'
import { Markdown } from '../components/assistant/Markdown'
import { MemoryApproval, memorySnapshot } from '../components/assistant/MemoryApproval'
import { ModelMark } from '../components/assistant/ModelMark'
import { ModelSheet, reasoningName } from '../components/assistant/ModelSheet'
import { AnswerStep, LiveStep, ReasoningStep, ToolStep } from '../components/assistant/Steps'
import { UsageKey } from '../components/assistant/Usage'
import { useDictation } from '../components/assistant/use-dictation'
import { PostdotLogo } from '../components/brand/PostdotLogo'
import { SolarIcon, type IconName } from '../components/Icon'
import { ActionButton } from '../components/primitives/ActionButton'
import { showToast } from '../components/Toast'
import { EmptyState, ErrorBanner, LoadingRow } from '../components/ui'
import {
    isAuthenticationError,
    listProjectSharedConversations,
    MobileApiError,
    readInstallationAccess,
    uploadPickedMedia,
} from '../lib/api'
import { tellBrowserBusy } from '../lib/assistant-at-work'
import {
    approvalCard,
    changeConversation,
    createConversation,
    decideAction,
    draftWithMentions,
    editedAt,
    listConversations,
    mentionQuery,
    messageWith,
    readChatStatus,
    sendMessage,
    stopAnswer,
    undoMemory,
    withMention,
    type ModelChoice,
} from '../lib/assistant-chat'
import { answerComposer, takeAssistantPrompt } from '../lib/assistant-handoff'
import { streamConversation } from '../lib/assistant-stream'
import { editImage, type OpenDesign } from '../lib/image-editing'
import { pickedMediaFile } from '../lib/media-attachments'
import { chooseFromPhone, takeWithCamera, type PhoneMedia } from '../lib/phone-media'
import { invalidateProjectQueries, queryCache, queryKeys } from '../lib/query-cache'
import { seedComposer } from '../lib/share'
import { useApp } from '../lib/state'
import { studioKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { circle, fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { MediaLibraryPickerSheet } from './MediaScreen'

const failureMessages = {
    key: studioKey('assistant_model_key_error'),
    access: studioKey('assistant_model_access_error'),
    billing: studioKey('assistant_model_access_error'),
    balance: studioKey('assistant_model_balance_error'),
    missing: studioKey('assistant_model_missing_error'),
    timeout: studioKey('assistant_model_timeout_error'),
    length: studioKey('assistant_model_length_error'),
    daily: studioKey('assistant_daily_limit_error'),
    temporary: studioKey('assistant_model_unavailable_error'),
    unreachable: studioKey('assistant_model_unavailable_error'),
    free: studioKey('assistant_settings_error_opencode_free'),
    unknown: studioKey('assistant_failure'),
}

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
    marked = false,
    onPress,
}: {
    readonly icon: IconName
    readonly label: string
    /** Something happens there. */
    readonly marked?: boolean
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
                borderRadius: RADIUS,
                opacity: pressed ? 0.6 : 1,
            })}>
            <SolarIcon name={icon} color={theme.ink} size={22} />
            {marked ? (
                <View
                    style={{
                        position: 'absolute',
                        top: 10,
                        end: 10,
                        width: 8,
                        height: 8,
                        borderRadius: circle(8),
                        backgroundColor: theme.highlight,
                    }}
                />
            ) : null}
        </Pressable>
    )
}

/**
 * The assistant, as the person has it in Studio: it opens ready to be written to, with the
 * earlier conversations in a drawer, the model on top and everything that goes in a message in
 * one place at the bottom. The image editor shows it beside a design, in a part of the screen.
 */
export function AssistantChatScreen({
    onClose,
    initialConversationId = null,
    initialMessageId = null,
    openDesign,
}: {
    readonly onClose: () => void
    readonly initialConversationId?: string | null
    readonly initialMessageId?: string | null
    readonly openDesign?: OpenDesign
}) {
    const app = useApp()
    const { say, t, theme, locale, client, connection, projectId, projects, expireSession } = app
    const router = useRouter()
    const [conversationId, setConversationId] = useState<string | null>(initialConversationId)
    const [draft, setDraft] = useState('')
    const [attached, setAttached] = useState<readonly AssistantReference[]>([])
    const [mentions, setMentions] = useState<readonly AssistantReference[]>([])
    const field = useRef<ComponentRef<typeof TextInput>>(null)
    const cursor = useRef(0)
    // The words as last typed: the cursor is told between two renders.
    const words = useRef('')
    // Set for the one render that moves the cursor: the person moves it the rest of the time.
    const [moveTo, setMoveTo] = useState<number | null>(null)
    const [mention, setMention] = useState<string | null>(null)
    const [sending, setSending] = useState(false)
    const [asked, setAsked] = useState<{ readonly text: string; readonly at: number } | null>(null)
    const [stopping, setStopping] = useState(false)
    /** The person ended this answer: it is over, not done. */
    const stopped = useRef(false)
    const [problem, setProblem] = useState<string | null>(null)
    const [choice, setChoice] = useState<ModelChoice | null>(null)
    const [drawer, setDrawer] = useState(false)
    const [sheet, setSheet] = useState<'model' | 'library' | null>(null)
    const [uploading, setUploading] = useState(false)
    const openDrawer = useCallback(() => setDrawer(true), [])
    const closeDrawer = useCallback(() => setDrawer(false), [])
    const [deciding, setDeciding] = useState<string | null>(null)
    const [undecided, setUndecided] = useState<string | null>(null)
    /** The message a search or memory provenance led to, until the page has gone to it. */
    const [target, setTarget] = useState<string | null>(initialMessageId)
    const list = useRef<FlatList<TranscriptRow>>(null)
    const atEnd = useRef(initialMessageId === null)
    /** Only a finger leaves the end: an answer that grows or shrinks moves the list too. */
    const dragged = useRef(false)
    /**
     * The new size is told before the native view has it: go to the end now, and once more when it
     * is on screen. The native view is asked, because the list reckons with its footer of before.
     */
    const followEnd = () => {
        const go = () => {
            if (atEnd.current) list.current?.getScrollResponder()?.scrollToEnd({ animated: false })
        }
        go()
        setTimeout(go, 60)
    }
    const appliedInitial = useRef<string | null>(
        initialConversationId === null ? null : `${initialConversationId}:${initialMessageId ?? ''}`
    )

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
    const access = useCachedQuery(connection === null ? null : queryKeys.access(), signal =>
        readInstallationAccess(connection!, signal)
    )
    useEffect(() => {
        if (isAuthenticationError(status.error)) void expireSession()
    }, [status.error, expireSession])

    const state = useConversation(conversationId)
    const conversation = chats.data?.find(({ id }) => id === conversationId) ?? null
    const connections = status.data?.connections ?? NOTHING
    const standard: ModelChoice | null =
        status.data?.model === undefined
            ? null
            : {
                  connectionId: status.data.defaultConnectionId ?? '',
                  model: status.data.model,
              }
    const model: ModelChoice | null =
        conversation === null
            ? (choice ?? standard)
            : {
                  connectionId: conversation.connectionId ?? '',
                  model: conversation.model,
                  reasoningLevel: conversation.reasoningLevel ?? null,
              }
    const provider = connections.find(
        ({ id, models }) =>
            (!model?.connectionId || id === model.connectionId) &&
            models.some(item => item.id === model?.model)
    )
    const known = provider?.models.find(({ id }) => id === model?.model)
    const modelName =
        provider && known ? modelLabel(known, provider.provider) : (model?.model ?? undefined)
    /** The model of this conversation was taken away since: another one has to be chosen. */
    const gone = conversation !== null && status.data !== undefined && provider === undefined

    // The question shows at once, and leaves when the server shows it too.
    const lastQuestion = [...state.entries].reverse().find(({ role }) => role === 'user')?.text
    const waiting = asked !== null && lastQuestion !== asked.text
    const working = isAssistantWorking(state, waiting)
    const { entries, activity, reasoningPartial } = state
    const rows = useMemo(() => {
        const thoughts =
            activity?.phase === 'tools' &&
            (activity.hasReasoning === true || reasoningPartial.trim() !== '')
        return assistantTranscriptRows(
            entries,
            activity?.tools ?? [],
            thoughts
                ? {
                      text: reasoningPartial,
                      hasReasoning: activity.hasReasoning === true,
                      ...(activity.reasoningDurationMs === undefined
                          ? {}
                          : { reasoningDurationMs: activity.reasoningDurationMs }),
                  }
                : undefined
        )
    }, [entries, activity, reasoningPartial])
    // It only grows during a conversation: another number says there may be something to read.
    const designChanges =
        openDesign?.id == null
            ? ''
            : `${conversationId}:${
                  entries.filter(
                      ({ block }) =>
                          block?.kind === 'image-design' && block.designId === openDesign.id
                  ).length
              }`
    const tellEditor = useRef(openDesign?.onTalk)
    tellEditor.current = openDesign?.onTalk
    useEffect(() => {
        tellEditor.current?.({ conversationId, changes: designChanges, working })
    }, [conversationId, designChanges, working])
    const moves = useMemo(() => assistantProjectChanges(entries, projectId), [entries, projectId])
    // Only the last question can still be answered, and what was answered shows it.
    const openChoice = [...entries]
        .reverse()
        .find(({ role, block }) => role === 'user' || block?.kind === 'choices')?.id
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
            const said = words.current.trimEnd()
            words.current = said === '' ? text : `${said} ${text}`
            cursor.current = words.current.length
            setDraft(words.current)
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

    // A result of the search opens on the words that were found.
    useEffect(() => {
        if (target === null) return
        const index = rows.findIndex(row => 'entry' in row && row.entry.id === target)
        if (index < 0) return
        setTarget(null)
        list.current?.scrollToIndex({ index, viewPosition: 0.1, animated: false })
    }, [rows, target])

    const open = useCallback((id: string | null, messageId?: string) => {
        setConversationId(id)
        setDrawer(false)
        setProblem(null)
        setAsked(null)
        setChoice(null)
        setAttached([])
        setMentions([])
        setTarget(messageId ?? null)
        atEnd.current = messageId === undefined
    }, [])

    // A draft handed over by the composer waits in the field: the person reads it, then sends it.
    useEffect(() => {
        const prompt = takeAssistantPrompt()
        if (prompt === null) return
        words.current = prompt
        cursor.current = prompt.length
        setDraft(prompt)
    }, [])

    useEffect(() => {
        if (initialConversationId === null) return
        const key = `${initialConversationId}:${initialMessageId ?? ''}`
        if (appliedInitial.current === key) return
        appliedInitial.current = key
        // The editor only repeats the conversation that began here.
        if (initialMessageId === null && initialConversationId === conversationId) return
        open(initialConversationId, initialMessageId ?? undefined)
    }, [initialConversationId, initialMessageId, conversationId, open])

    async function send(text: string, choiceEntryId?: string) {
        if (connection === null || projectId === null || sending || state.running || gone) return
        if (text === '') return
        setProblem(null)
        setSending(true)
        stopped.current = false
        setAsked({ text, at: Date.now() })
        atEnd.current = true
        dragged.current = false
        try {
            const designId = await openDesign?.keep()
            if (designId === null) throw new Error('The open design could not be saved')
            let id = conversationId
            if (id === null) {
                const created = await createConversation(connection, choice)
                id = created.id
                // Before the list has arrived, one chat alone would pass for the whole list.
                if (chats.data === undefined) queryCache.invalidate(queryKeys.chats())
                else queryCache.set(queryKeys.chats(), [created, ...chats.data])
                setConversationId(id)
            }
            await sendMessage(connection, id, {
                text,
                projectId,
                ...(choiceEntryId === undefined ? {} : { choiceEntryId }),
                ...(designId === undefined ? {} : { designId }),
            })
            if (choiceEntryId === undefined) {
                setDraft('')
                words.current = ''
                setAttached([])
                setMentions([])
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
        stopped.current = true
        await stopAnswer(connection, conversationId).catch(fail)
        setStopping(false)
    }

    async function decide(callId: string, allow: boolean, edits?: AssistantMemoryDecision) {
        if (connection === null || conversationId === null || deciding !== null) return
        setDeciding(callId)
        setUndecided(null)
        try {
            await decideAction(connection, conversationId, callId, allow, edits)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setUndecided(callId)
        } finally {
            setDeciding(null)
        }
    }

    async function undo(callId: string | undefined) {
        if (connection === null || conversationId === null || callId === undefined) return false
        await undoMemory(connection, conversationId, callId)
        return true
    }

    async function pick(next: ModelChoice) {
        if (connection === null) return
        if (conversationId === null) return setChoice(next)
        const id = conversationId
        // It shows at once: the picker stays open while a level is tried.
        queryCache.set(
            queryKeys.chats(),
            (chats.data ?? []).map(item => (item.id === id ? { ...item, ...next } : item))
        )
        try {
            await changeConversation(connection, id, next)
        } catch (caught) {
            fail(caught)
        } finally {
            queryCache.invalidate(queryKeys.chats())
        }
    }

    /** Writes for the person, and leaves the cursor where they go on. */
    function write(text: string, at = text.length) {
        setDraft(text)
        words.current = text
        cursor.current = at
        setMoveTo(at)
        setMention(mentionQuery(text, at))
        // The field takes the keyboard once the sheet that asked is gone.
        setTimeout(() => field.current?.focus(), 60)
    }

    function chooseMention(reference: AssistantReference) {
        const next = withMention(draft, cursor.current, reference)
        setMentions(now => [...now.filter(({ title }) => title !== reference.title), reference])
        write(next.draft, next.cursor)
        setMention(null)
    }

    function leaveTo(path: '/assistant/settings' | '/assistant/connection') {
        setSheet(null)
        router.push(path)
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

    const written = messageWith(attached, draftWithMentions(draft, mentions))
    // Beside a design there is no room for it.
    const hasBrowser =
        openDesign === undefined &&
        status.data?.browserEnabled === true &&
        access.data?.enabledLabsFeatures.includes('assistant-browser') === true
    // Between two actions it thinks: it still has the browser, until its answer ends.
    const acts = (state.activity?.tools ?? []).some(({ name }) => name.startsWith('browser_'))
    const [browsed, setBrowsed] = useState(false)
    useEffect(() => {
        if (!state.running) setBrowsed(false)
        else if (acts) setBrowsed(true)
    }, [state.running, acts, conversationId])
    const browsing = hasBrowser && state.running && (acts || browsed)
    useEffect(() => {
        tellBrowserBusy(browsing)
        return () => tellBrowserBusy(false)
    }, [browsing])
    const openBrowser = () =>
        router.push({
            pathname: '/assistant/browser',
            params: conversationId === null ? {} : { conversation: conversationId },
        })
    const slash = detectAssistantSlashQuery(draft)
    const images = access.data?.enabledLabsFeatures.includes('assistant-media-generation') === true
    const projectLine = (id: string) => {
        const project = projects.find(item => item.id === id)
        return project === undefined ? null : (
            <Text
                style={{
                    textAlign: 'center',
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 13,
                }}>
                {say('assistant_project_now_label', { project: project.name })}
            </Text>
        )
    }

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
        <HistoryDrawer
            visible={drawer}
            conversations={chats.data}
            current={conversationId}
            projectId={projectId}
            projects={projects}
            shared={shared.data}
            canManage={access.data?.isAdmin === true}
            onOpen={openDrawer}
            onClose={closeDrawer}
            onSelect={open}
            onNew={() => open(null)}
            inside={openDesign !== undefined}>
            <SafeAreaView
                style={{ flex: 1, backgroundColor: theme.background }}
                edges={openDesign ? [] : ['top', 'bottom', 'left', 'right']}>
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
                        {modelName === undefined ? null : (
                            <ModelMark connection={provider} model={model?.model} size={18} />
                        )}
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
                        {known?.reasoningLevels?.length && model?.reasoningLevel ? (
                            <Text
                                numberOfLines={1}
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 14,
                                }}>
                                {say(reasoningName(model.reasoningLevel))}
                            </Text>
                        ) : null}
                        {connections.length === 0 ? null : (
                            <SolarIcon name="chevronDown" color={theme.muted} size={16} />
                        )}
                    </Pressable>
                    {hasBrowser ? (
                        <Round
                            icon="globe"
                            label={say('assistant_browser_title')}
                            marked={browsing}
                            onPress={openBrowser}
                        />
                    ) : null}
                    {started ? (
                        <Round icon="pen" label={t('assistant_new')} onPress={() => open(null)} />
                    ) : null}
                    <Round icon="close" label={t('common_close')} onPress={onClose} />
                </View>

                <KeyboardAvoidingView
                    style={{ flex: 1 }}
                    behavior="padding"
                    enabled={openDesign === undefined}>
                    {!started ? (
                        <ScrollView
                            keyboardShouldPersistTaps="handled"
                            contentContainerStyle={{
                                flexGrow: 1,
                                justifyContent: 'center',
                                alignItems: 'center',
                                padding: openDesign ? 12 : 24,
                                gap: openDesign ? 10 : 20,
                            }}>
                            <PostdotLogo size={openDesign ? 28 : 40} color={theme.ink} />
                            <Text
                                accessibilityRole="header"
                                style={{
                                    maxWidth: 320,
                                    textAlign: 'center',
                                    color: theme.ink,
                                    fontFamily: fontFor(600, locale),
                                    ...(openDesign
                                        ? { fontSize: 17, lineHeight: 24 }
                                        : { fontSize: 22, lineHeight: 30 }),
                                }}>
                                {openDesign ? t('image_assistant_hint') : say('assistant_empty')}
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
                            keyExtractor={(row, index) =>
                                'entry' in row
                                    ? row.entry.id
                                    : 'kind' in row
                                      ? row.id
                                      : `${row.call.id}:${index}`
                            }
                            onScrollToIndexFailed={({ index, averageItemLength }) => {
                                // The rows above are not measured yet: get near, then to it.
                                list.current?.scrollToOffset({
                                    offset: index * averageItemLength,
                                    animated: false,
                                })
                                setTimeout(
                                    () =>
                                        list.current?.scrollToIndex({
                                            index,
                                            viewPosition: 0.1,
                                            animated: false,
                                        }),
                                    80
                                )
                            }}
                            keyboardShouldPersistTaps="handled"
                            contentContainerStyle={{ padding: 16, paddingTop: 8, gap: 20 }}
                            scrollEventThrottle={32}
                            onScroll={({ nativeEvent }) => {
                                const { contentOffset, contentSize, layoutMeasurement } =
                                    nativeEvent
                                const left =
                                    contentSize.height - contentOffset.y - layoutMeasurement.height
                                if (left < 120) {
                                    atEnd.current = true
                                    dragged.current = false
                                } else if (dragged.current) atEnd.current = false
                            }}
                            onScrollBeginDrag={() => {
                                dragged.current = true
                            }}
                            onContentSizeChange={followEnd}
                            renderItem={({ item: row }) => {
                                if ('kind' in row)
                                    return (
                                        <ReasoningStep
                                            text={row.reasoning}
                                            durationMs={row.reasoningDurationMs}
                                            truncated={row.reasoningTruncated}
                                        />
                                    )
                                if ('call' in row) return <ToolStep row={row} />
                                const { entry } = row
                                // The page beside the conversation shows it already.
                                if (
                                    entry.block?.kind === 'image-design' &&
                                    entry.block.designId === openDesign?.id
                                )
                                    return null
                                const moved = moves.before.get(entry.id)
                                if (entry.role === 'user')
                                    return (
                                        <View style={{ gap: 14 }}>
                                            {moved === undefined ? null : projectLine(moved)}
                                            <Question text={entry.text} />
                                        </View>
                                    )
                                if (entry.role === 'tool' && !entry.block)
                                    return entry.isError === true ? (
                                        <Text
                                            style={{
                                                color: theme.danger,
                                                fontFamily: fontFor(400, locale),
                                                fontSize: 14,
                                            }}>
                                            {say('assistant_action_failed', {
                                                action: entry.text.slice(0, 120),
                                            })}
                                        </Text>
                                    ) : null
                                return (
                                    <View style={{ gap: 10 }}>
                                        {entry.text === '' || entry.block ? null : (
                                            <Markdown
                                                text={displayAssistantReferences(entry.text)}
                                            />
                                        )}
                                        {entry.block ? (
                                            <AssistantBlocks
                                                blocks={[entry.block]}
                                                {...(working || gone || openChoice !== entry.id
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
                                                onOpenPerformance={() =>
                                                    router.push('/performance')
                                                }
                                                onUndoMemory={() => undo(entry.toolCallId)}
                                                onOpenDesign={
                                                    openDesign
                                                        ? null
                                                        : designId =>
                                                              void editImage({
                                                                  kind: 'design',
                                                                  designId,
                                                                  asCopy: false,
                                                                  conversationId,
                                                              })
                                                }
                                            />
                                        ) : null}
                                        {entry.block || entry.text.trim() === '' ? null : (
                                            <AnswerActions
                                                text={displayAssistantReferences(entry.text)}
                                                forPost={openDesign === undefined}
                                            />
                                        )}
                                    </View>
                                )
                            }}
                            ListFooterComponent={
                                <View style={{ gap: 16 }}>
                                    {waiting ? <Question text={asked.text} /> : null}
                                    <LiveStep state={state} sentAt={waiting ? asked.at : null} />
                                    {state.partial === '' ? null : (
                                        <Markdown text={state.partial} />
                                    )}
                                    <AnswerStep
                                        conversationId={conversationId}
                                        running={state.running}
                                        answering={state.partial !== ''}
                                        completed={
                                            state.failure === null &&
                                            state.approvals.length === 0 &&
                                            !stopped.current
                                        }
                                    />
                                    {/* Said before the message leaves: it would act in this project. */}
                                    {moves.next === undefined || working
                                        ? null
                                        : projectLine(moves.next)}
                                    {state.approvals.map(approval => {
                                        const memory = memorySnapshot(approval)
                                        const { callId } = approval
                                        return memory === null ? (
                                            <AssistantApproval
                                                key={callId}
                                                approval={approvalCard(approval)}
                                                deciding={deciding === callId}
                                                failed={undecided === callId}
                                                onDecide={decision =>
                                                    void decide(callId, decision === 'approve')
                                                }
                                            />
                                        ) : (
                                            <MemoryApproval
                                                key={callId}
                                                snapshot={memory}
                                                deciding={deciding === callId}
                                                failed={undecided === callId}
                                                onDecide={(allow, edits) =>
                                                    void decide(callId, allow, edits)
                                                }
                                            />
                                        )
                                    })}
                                    {state.failure !== null && !working ? (
                                        <View style={{ gap: 8 }}>
                                            <ErrorBanner
                                                mark={
                                                    <Gesture gesture="failed" on={theme.surface} />
                                                }
                                                message={say(
                                                    failureMessages[
                                                        assistantFailureKind(state.failure)
                                                    ]
                                                )}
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

                    {!started && draft === '' && usable && openDesign === undefined ? (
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
                                    onPress={() => write(say(key))}
                                    style={({ pressed }) => ({
                                        width: 176,
                                        minHeight: 64,
                                        padding: 12,
                                        justifyContent: 'center',
                                        borderRadius: RADIUS,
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
                    {browsing ? (
                        <View
                            accessibilityLiveRegion="polite"
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 12,
                                paddingStart: 16,
                                paddingEnd: 12,
                                paddingBottom: 8,
                            }}>
                            <Text
                                numberOfLines={2}
                                style={{
                                    flex: 1,
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 14,
                                }}>
                                {say('browser_agent_using')}
                            </Text>
                            <ActionButton
                                label={say('browser_show')}
                                variant="secondary"
                                fontSize={14}
                                onPress={openBrowser}
                            />
                        </View>
                    ) : null}
                    {problem === null ? null : (
                        <View style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
                            <ErrorBanner message={problem} />
                        </View>
                    )}
                    {gone ? (
                        <View style={{ paddingHorizontal: 12, paddingBottom: 8, gap: 8 }}>
                            <Text
                                style={{
                                    color: theme.ink,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 14,
                                    lineHeight: 20,
                                }}>
                                {`${say('assistant_model_disabled', { model: conversation.model })} ${say('assistant_model_disabled_choose')}`}
                            </Text>
                            {standard === null ? null : (
                                <ActionButton
                                    variant="secondary"
                                    label={say('assistant_use_default', { model: standard.model })}
                                    onPress={() => void pick({ ...standard, reasoningLevel: null })}
                                />
                            )}
                        </View>
                    ) : null}
                    {slash !== null ? (
                        <CommandPanel
                            query={slash}
                            images={images}
                            onChoose={command => write(command.prompt)}
                        />
                    ) : mention !== null ? (
                        <MentionPanel query={mention} onChoose={chooseMention} />
                    ) : null}
                    <Composer
                        inputRef={field}
                        value={draft}
                        mentions={mentions}
                        cursor={moveTo}
                        onCursor={at => {
                            cursor.current = at
                            setMoveTo(null)
                            setMention(mentionQuery(words.current, at))
                        }}
                        onChangeText={text => {
                            cursor.current = editedAt(words.current, text)
                            words.current = text
                            setDraft(text)
                            setMention(mentionQuery(text, cursor.current))
                        }}
                        usage={
                            state.usage !== undefined &&
                            (state.usage.total > 0 || state.usage.compactedAt !== null) ? (
                                <UsageKey usage={state.usage} />
                            ) : null
                        }
                        placeholder={t('assistant_message_placeholder')}
                        running={state.running}
                        sending={sending}
                        stopping={stopping}
                        canSend={usable && written !== '' && !uploading && !gone}
                        dictation={status.data?.transcription === undefined ? null : dictation}
                        attachLabel={say('assistant_attach')}
                        attach={[
                            [
                                {
                                    id: 'camera',
                                    icon: 'camera',
                                    label: say('media_webcam_title'),
                                    onPress: () => void attachFromPhone(takeWithCamera),
                                },
                                {
                                    id: 'phone',
                                    icon: 'upload',
                                    label: t('media_add'),
                                    onPress: () => void attachFromPhone(chooseFromPhone),
                                },
                                {
                                    id: 'library',
                                    icon: 'gallery',
                                    label: say('assistant_attach_library'),
                                    onPress: () => setSheet('library'),
                                },
                            ],
                            [
                                {
                                    id: 'mention',
                                    icon: 'mention',
                                    label: say('assistant_attach_mention'),
                                    onPress: () => {
                                        const at = cursor.current
                                        const lead = /(?:^|\s)$/u.test(draft.slice(0, at))
                                            ? '@'
                                            : ' @'
                                        write(
                                            draft.slice(0, at) + lead + draft.slice(at),
                                            at + lead.length
                                        )
                                    },
                                },
                            ],
                        ]}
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
                                                borderRadius: RADIUS,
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
                                    {uploading ? (
                                        <LoadingRow label={t('compose_uploading')} />
                                    ) : null}
                                </ScrollView>
                            )
                        }
                    />
                </KeyboardAvoidingView>

                <ModelSheet
                    visible={sheet === 'model'}
                    connections={connections}
                    chosen={model}
                    {...(access.data?.isAdmin === true
                        ? {
                              services: {
                                  onManage: () => leaveTo('/assistant/settings'),
                                  onAdd: () => leaveTo('/assistant/connection'),
                              },
                          }
                        : {})}
                    onClose={() => setSheet(null)}
                    onChoose={next => {
                        setSheet(null)
                        // A level is the model's own: another one begins from its default.
                        void pick({ ...next, reasoningLevel: null })
                    }}
                    onChooseReasoning={reasoningLevel => {
                        if (model !== null) void pick({ ...model, reasoningLevel })
                    }}
                />
                <MediaLibraryPickerSheet
                    visible={sheet === 'library'}
                    onClose={() => setSheet(null)}
                    initialSelection={NOTHING}
                    onConfirm={chosen => {
                        for (const { assetId, fileName } of chosen)
                            attach('media', assetId, fileName)
                        setSheet(null)
                    }}
                />
            </SafeAreaView>
        </HistoryDrawer>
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
                borderRadius: RADIUS,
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

/** Under an answer: take its words, or begin a post with them. */
function AnswerActions({
    text,
    forPost,
}: {
    readonly text: string
    /** Beside a design, a new post would leave it. */
    readonly forPost: boolean
}) {
    const { say, theme } = useApp()
    const router = useRouter()
    const key = (icon: IconName, label: string, onPress: () => void) => (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            hitSlop={4}
            onPress={onPress}
            style={({ pressed }) => ({
                width: 40,
                height: 40,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: pressed ? 0.6 : 1,
            })}>
            <SolarIcon name={icon} color={theme.muted} size={18} />
        </Pressable>
    )
    return (
        <View style={{ flexDirection: 'row', marginStart: -11, marginVertical: -8 }}>
            {key('copy', say('common_copy'), () => {
                void Clipboard.setStringAsync(text).then(() => showToast(say('two_factor_copied')))
            })}
            {!forPost
                ? null
                : key('pen', say('nav_new_publication'), () => {
                      // Asked from a composer: the answer goes back to that one.
                      if (answerComposer(text)) {
                          router.back()
                          return
                      }
                      seedComposer({ text, files: [] })
                      router.push({ pathname: '/compose', params: { shared: String(Date.now()) } })
                  })}
        </View>
    )
}
