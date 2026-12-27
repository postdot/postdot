import { displayAssistantReferences, type AssistantReference } from '@postdot/core'
import {
    assistantDailyLimit,
    assistantFailureKind,
    assistantModelUnavailable,
    assistantProjectChanges,
    assistantTranscriptRows,
    type EntryView,
} from '@postdot/core/assistant-conversation'
import {
    assistantAlternatives,
    modelLabel,
    type AssistantReasoningLevel,
} from '@postdot/core/assistant-models'
import { Button } from '@postdot/ui/components/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { cn } from '@postdot/ui/lib/utils'
import { m as motion, MotionConfig, MotionLazy, useReducedMotion } from '@postdot/ui/motion'
import { AddIcon } from '@solar-icons/react/linear/add'
import { ArrowUpIcon } from '@solar-icons/react/linear/arrow-up'
import { BotIcon } from '@solar-icons/react/linear/bot'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { GlobalIcon } from '@solar-icons/react/linear/global'
import { MentionCircleIcon } from '@solar-icons/react/linear/mention-circle'
import { StopIcon } from '@solar-icons/react/linear/stop'
import { UploadIcon } from '@solar-icons/react/linear/upload'
import {
    Fragment,
    useEffect,
    useEffectEvent,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type FormEvent,
} from 'react'
import Markdown, { type AllowElement, type ExtraProps } from 'react-markdown'

import {
    AssistantAnswerActivity,
    AssistantLiveActivity,
    AssistantReasoningBlock,
    AssistantToolRow,
} from '@/components/assistant-activity'
import { ApprovalCard } from '@/components/assistant-approval-card'
import { AssistantBlockView, AssistantOpenButton } from '@/components/assistant-block'
import { AssistantContextWidget } from '@/components/assistant-context-widget'
import { AssistantDictation } from '@/components/assistant-dictation'
import { AssistantGesture } from '@/components/assistant-gesture'
import {
    AssistantMarkdownLink,
    assistantMarkdownOptions,
} from '@/components/assistant-markdown-link'
import {
    AssistantMemoryPreferencesButton,
    AssistantMemorySaved,
    isMemoryApproval,
    MemoryApprovalCard,
} from '@/components/assistant-memory-card'
import {
    AssistantMentionComposer,
    type AssistantComposerHandle,
} from '@/components/assistant-mention-composer'
import { AssistantUserMessage } from '@/components/assistant-message-parts'
import { AssistantModelPicker } from '@/components/assistant-model-picker'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { ApplyToComposerButton } from '@/components/composer-assistant-actions'
import { MediaAttachmentPicker, type MediaSelection } from '@/components/media-attachment-picker'
import { SharedScopePill } from '@/components/shared-assistant-scope'
import { linkStudioPaths, studioAnswerLink } from '@/lib/assistant-layout'
import {
    InsideAssistantProvider,
    type OpenDesign,
    useInsideAssistant,
} from '@/lib/assistant-surface'
import { copyToClipboard } from '@/lib/clipboard'
import { composerBridgeCandidateText } from '@/lib/composer-assistant-bridge'
import { useDashboardGlobal, useIsLabsFeatureEnabled } from '@/lib/dashboard-context'
import {
    isInExtensionPanel,
    pictureName,
    takeHandover,
    usePanelHandover,
    usePanelStops,
    usePanelTab,
} from '@/lib/extension-panel'
import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { withSharedText } from '@/lib/incoming-share'
import * as m from '@/paraglide/messages.js'

const failureMessages: Partial<Record<ReturnType<typeof assistantFailureKind>, () => string>> = {
    key: m.assistant_model_key_error,
    access: m.assistant_model_access_error,
    billing: m.assistant_model_access_error,
    balance: m.assistant_model_balance_error,
    missing: m.assistant_model_missing_error,
    timeout: m.assistant_model_timeout_error,
    length: m.assistant_model_length_error,
    free: m.assistant_settings_error_opencode_free,
}

function failureMessage(failure: string) {
    const specific = failureMessages[assistantFailureKind(failure)]
    if (specific) return specific()
    if (assistantDailyLimit(failure)) return m.assistant_daily_limit_error()
    return assistantModelUnavailable(failure)
        ? m.assistant_model_unavailable_error()
        : m.assistant_failure()
}

const actionLabels: Record<string, () => string> = {
    read_reference: m.assistant_references,
    list_projects: m.assistant_action_list_projects,
    list_channels: m.assistant_action_list_channels,
    list_publications: m.assistant_action_list_publications,
    list_manual_due: m.assistant_action_list_manual_due,
    read_publication: m.assistant_action_read_publication,
    search: m.assistant_action_search,
    list_tags: m.assistant_action_list_tags_label,
    list_channel_sets: m.assistant_action_list_channel_sets_label,
    list_signatures: m.assistant_action_list_signatures_label,
    list_clients: m.assistant_action_list_clients_label,
    create_draft: m.assistant_action_create_draft,
    edit_draft: m.assistant_action_edit_draft_label,
    open_tools: m.assistant_action_open_tools_label,
    attach_media: m.assistant_action_attach_media,
    schedule_publications: m.assistant_action_schedule_publications,
    cancel_publications: m.assistant_action_cancel_publications,
    restore_publications: m.publication_restore,
    cancel_post: m.assistant_action_cancel_post,
    duplicate_post: m.assistant_action_duplicate_post,
    delete_post: m.assistant_action_delete_post,
    restore_post: m.assistant_action_restore_post,
    mark_published: m.assistant_action_mark_published,
    retry_failed: m.assistant_action_retry_failed,
    delete_draft: m.assistant_action_delete_draft,
    set_publication_recurrence: m.publication_recurrence_title,
    create_tag: m.assistant_action_create_tag_label,
    rename_tag: m.assistant_action_rename_tag_label,
    archive_tag: m.assistant_action_archive_tag_label,
    assign_tags: m.assistant_action_assign_tags_label,
    create_channel_set: m.assistant_action_create_channel_set_label,
    rename_channel_set: m.assistant_action_rename_channel_set_label,
    delete_channel_set: m.assistant_action_delete_channel_set_label,
    create_signature: m.assistant_action_create_signature_label,
    edit_signature: m.assistant_action_edit_signature_label,
    delete_signature: m.assistant_action_delete_signature_label,
    create_client: m.assistant_action_create_client_label,
    rename_client: m.assistant_action_rename_client_label,
    delete_client: m.assistant_action_delete_client_label,
    assign_client: m.assistant_action_assign_client_label,
    edit_design: m.assistant_action_edit_design_label,
    export_design: m.assistant_action_export_design_label,
    read_designs: m.image_designs_title,
    see_design: m.assistant_action_see_design_label,
    list_notifications: m.assistant_action_notifications_list,
    mark_notifications_read: m.assistant_action_mark_notifications_read,
    list_approval_requests: m.assistant_action_approval_requests_list,
    submit_for_approval: m.assistant_action_submit_for_approval,
    approve_publication_request: m.assistant_action_approve_publication_request,
    reject_publication_request: m.assistant_action_reject_publication_request,
    list_review_links: m.assistant_action_list_review_links,
    create_review_link: m.assistant_action_create_review_link,
    revoke_review_link: m.assistant_action_revoke_review_link,
    tab_read: m.assistant_action_tab_read_label,
    tab_open: m.assistant_action_tab_open_label,
    tab_upload: m.assistant_action_tab_write_label,
    tab_wait: m.assistant_action_tab_read_label,
    tab_screenshot: m.assistant_action_tab_read_label,
    tab_type: m.assistant_action_tab_write_label,
    tab_submit: m.assistant_action_tab_press_label,
    tab_click: m.assistant_action_tab_press_label,
    tab_press: m.assistant_action_tab_press_label,
    browser_submit: m.assistant_action_browser_submit,
    browser_click: m.assistant_action_browser_click,
    browser_press: m.assistant_action_browser_press,
    browser_type: m.assistant_action_browser_type,
    remember: m.assistant_action_remember,
    propose_guideline: m.guideline_action,
    forget: m.assistant_action_forget,
    list_memories: m.assistant_action_list_memories,
}

const actionLabel = (name: string) => actionLabels[name]?.() ?? name
const emptyMediaSelections: readonly MediaSelection[] = []
const readTools = new Set([
    'read_reference',
    'list_projects',
    'list_channels',
    'list_publications',
    'list_manual_due',
    'read_publication',
    'search',
    'list_memories',
    'list_tags',
    'list_channel_sets',
    'list_signatures',
    'list_clients',
    'list_notifications',
    'list_approval_requests',
    'list_review_links',
    'read_designs',
    'see_design',
    'open_tools',
])

async function post(path: string, body?: unknown, method: 'POST' | 'DELETE' = 'POST') {
    return fetch(path, {
        method,
        credentials: 'same-origin',
        ...(body === undefined
            ? {}
            : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    })
}

function AssistantAttachMenu({
    disabled,
    onOpenLibrary,
    onUploadFromDevice,
    onInsertMention,
}: {
    readonly disabled: boolean
    readonly onOpenLibrary?: () => void
    readonly onUploadFromDevice?: () => void
    readonly onInsertMention: () => void
}) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={
                    <IconButton
                        type="button"
                        variant="ghost"
                        size="icon"
                        data-assistant-attach-trigger="true"
                        label={m.assistant_attach()}
                        disabled={disabled}
                        className="rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                    />
                }>
                <AddIcon aria-hidden="true" className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="rounded-lg p-1">
                {onOpenLibrary ? (
                    <DropdownMenuItem className="rounded-[8px]" onClick={onOpenLibrary}>
                        <GalleryIcon aria-hidden="true" />
                        {m.assistant_attach_library()}
                    </DropdownMenuItem>
                ) : null}
                {onUploadFromDevice ? (
                    <DropdownMenuItem className="rounded-[8px]" onClick={onUploadFromDevice}>
                        <UploadIcon aria-hidden="true" />
                        {m.assistant_attach_device()}
                    </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem className="rounded-[8px]" onClick={onInsertMention}>
                    <MentionCircleIcon aria-hidden="true" />
                    {m.assistant_attach_mention()}
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    )
}

export function AssistantConversation({
    projectId,
    visible,
    controls,
    openDesign,
}: {
    readonly projectId: string | null
    readonly visible: boolean
    readonly controls?: React.ReactNode
    /** Beside the image editor: what a message is about, saved before the message leaves. */
    readonly openDesign?: OpenDesign
}) {
    const { locale } = useLanguage()
    const workspace = useAssistantWorkspace()
    const browserLabsEnabled = useIsLabsFeatureEnabled('assistant-browser')
    const imageGenerationLabsEnabled = useIsLabsFeatureEnabled('assistant-media-generation')
    const {
        state,
        draft,
        setDraft,
        readingPosition,
        conversationId,
        connections,
        defaultConnectionId,
        defaultModel,
        active,
        transcription,
    } = workspace
    /** The person ended this answer: it is over, not done. */
    const stopped = useRef(false)
    const [sendError, setSendError] = useState<string>()
    const [dictationError, setDictationError] = useState<string>()
    const [mediaError, setMediaError] = useState<string>()
    useEffect(() => {
        setMediaError(undefined)
    }, [projectId])
    const [uploadingMedia, setUploadingMedia] = useState(false)
    const [mediaToolbar, setMediaToolbar] = useState<HTMLDivElement | null>(null)
    const composerRef = useRef<AssistantComposerHandle | null>(null)
    const deviceFileInputRef = useRef<HTMLInputElement | null>(null)
    const mediaNames = useRef(new Map<string, string>())
    const [changingModel, setChangingModel] = useState(false)
    const activeConnectionId = active?.connectionId ?? defaultConnectionId
    const activeModelId = active?.model ?? defaultModel
    const activeReasoningLevel = active?.reasoningLevel ?? null
    const disabledModel =
        !!active &&
        !connections.some(
            connection =>
                (active.connectionId === undefined ||
                    active.connectionId === '' ||
                    connection.id === active.connectionId) &&
                connection.models.some(model => model.id === active.model)
        )
    const scoped = (path: string, id = conversationId) =>
        id ? `${path}?conversationId=${encodeURIComponent(id)}` : path
    async function pickModel(selection: { readonly connectionId: string; readonly model: string }) {
        setSendError(undefined)
        setChangingModel(true)
        try {
            if (conversationId) {
                await workspace.updateConversation(conversationId, selection)
            } else {
                await workspace.createConversation(selection)
            }
            return true
        } catch {
            setSendError(m.assistant_history_error())
            return false
        } finally {
            setChangingModel(false)
        }
    }
    async function pickReasoning(reasoningLevel: AssistantReasoningLevel | null) {
        setSendError(undefined)
        setChangingModel(true)
        try {
            if (conversationId) {
                await workspace.updateConversation(conversationId, { reasoningLevel })
            } else if (defaultModel) {
                await workspace.createConversation({
                    connectionId: defaultConnectionId,
                    model: defaultModel,
                    reasoningLevel,
                })
            }
        } catch {
            setSendError(m.assistant_history_error())
        } finally {
            setChangingModel(false)
        }
    }
    const stops = usePanelStops()
    const stopAnswer = useEffectEvent(() => {
        if (stops === 0 || !state.running) return
        stopped.current = true
        void post(scoped('/api/assistant/stop'))
    })
    useEffect(() => stopAnswer(), [stops])
    const handover = usePanelHandover()
    useEffect(() => {
        if (handover?.to !== 'assistant' || !visible) return
        takeHandover(handover)
        const { picture, text } = handover
        setDraft(withSharedText(draft, text))
        // Once the words are in the editor, or they would replace the picture.
        if (picture !== null && projectId !== null)
            requestAnimationFrame(() =>
                composerRef.current?.uploadFiles([
                    new File([picture], pictureName(picture.type), { type: picture.type }),
                ])
            )
        composerRef.current?.focus()
    }, [handover, visible, draft, projectId, setDraft])
    const [sending, setSending] = useState(false)
    const [acceptedChoice, setAcceptedChoice] = useState<{
        conversationId: string
        entryId: string
        option: string
    }>()
    const sendingRef = useRef(false)
    const transcript = useRef<HTMLDivElement>(null)

    const messageTarget = workspace.messageTarget
    const reachedTarget = useRef<typeof messageTarget>(undefined)

    useLayoutEffect(() => {
        const element = transcript.current
        if (!visible || !element) return
        if (messageTarget !== undefined && messageTarget !== reachedTarget.current) {
            const message = element.querySelector<HTMLElement>(
                `[data-assistant-message="${CSS.escape(messageTarget.messageId)}"]`
            )
            if (message === null) return
            reachedTarget.current = messageTarget
            message.focus({ preventScroll: true })
            element.scrollTop +=
                message.getBoundingClientRect().top - element.getBoundingClientRect().top - 16
            readingPosition.current = element.scrollTop
            return
        }
        element.scrollTop = Number.isFinite(readingPosition.current)
            ? readingPosition.current
            : element.scrollHeight
    }, [visible, readingPosition, state, workspace.pendingSendStartedAt, messageTarget])

    async function send(
        event?: FormEvent,
        choice?: { entryId: string; option: string },
        /** Asks this again and leaves what is being written alone. */
        again?: string
    ) {
        event?.preventDefault()
        const text = choice?.option ?? again ?? draft.trim()
        // Nothing can be sent before the card is answered: show it.
        if (state.approvals.length > 0)
            transcript.current
                ?.querySelector('[data-assistant-approval]')
                ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        if (
            text.length === 0 ||
            state.running ||
            disabledModel ||
            uploadingMedia ||
            sendingRef.current
        )
            return
        setSendError(undefined)
        setDictationError(undefined)
        setMediaError(undefined)
        sendingRef.current = true
        setSending(true)
        stopped.current = false
        readingPosition.current = Infinity
        workspace.beginPendingSend(conversationId)
        try {
            const designId = await openDesign?.keep()
            if (designId === null) throw new Error('The open design could not be saved')
            const id = conversationId ?? (await workspace.createConversation())
            workspace.attachPendingSend(id)
            const response = await post(scoped('/api/assistant/messages', id), {
                text,
                ...(choice ? { choiceEntryId: choice.entryId } : {}),
                ...(projectId === null ? {} : { projectId }),
                ...(designId === undefined ? {} : { designId }),
                ...(isInExtensionPanel() ? { inExtension: true } : {}),
            })
            if (response.ok) {
                readingPosition.current = Infinity
                if (choice) setAcceptedChoice({ conversationId: id, ...choice })
                else if (again === undefined) workspace.clearDraft(id, draft)
                void workspace.refreshHistory()
            } else {
                workspace.clearPendingSend()
                setSendError(
                    response.status === 429 ? m.assistant_busy() : m.assistant_send_failed()
                )
                if (response.status === 409) await workspace.refreshStatus()
            }
        } catch {
            workspace.clearPendingSend()
            setSendError(m.assistant_send_failed())
        } finally {
            sendingRef.current = false
            setSending(false)
        }
    }

    const liveTools = state.activity?.tools
    const activityPhase = state.activity?.phase
    const activityHasReasoning = state.activity?.hasReasoning === true
    const activityReasoningDurationMs = state.activity?.reasoningDurationMs
    const transcriptRows = useMemo(() => {
        const hasLiveReasoning =
            activityPhase === 'tools' &&
            (activityHasReasoning || state.reasoningPartial.trim().length > 0)
        return assistantTranscriptRows(
            state.entries,
            liveTools ?? [],
            hasLiveReasoning
                ? {
                      text: state.reasoningPartial,
                      hasReasoning: activityHasReasoning,
                      ...(activityReasoningDurationMs === undefined
                          ? {}
                          : { reasoningDurationMs: activityReasoningDurationMs }),
                  }
                : undefined
        )
    }, [
        state.entries,
        liveTools,
        activityPhase,
        activityHasReasoning,
        activityReasoningDurationMs,
        state.reasoningPartial,
    ])
    const projectChanges = useMemo(
        () => assistantProjectChanges(state.entries, projectId),
        [projectId, state.entries]
    )
    const latestReplyOrChoice = state.entries.findLast(
        entry => entry.role === 'user' || entry.block?.kind === 'choices'
    )
    const lastQuestion = state.entries.findLast(entry => entry.role === 'user')?.text
    const choices = new Map(
        state.entries.flatMap(entry =>
            entry.choiceEntryId ? [[entry.choiceEntryId, entry.text] as const] : []
        )
    )
    const showUsageWidget =
        state.usage !== undefined && (state.usage.total > 0 || state.usage.compactedAt !== null)
    // Separate docked Studio side panel from the Studio page by surface tone, never a structural border.
    const paneSurfaceClass = workspace.assistant
        ? 'bg-surface-background'
        : 'bg-surface-canvas [--gesture-hole:var(--surface-canvas)]'

    const composerToolbar = (
        <div
            data-assistant-toolbar="true"
            className="flex flex-nowrap items-center justify-between gap-1.5 px-2 pt-0.5 pb-2">
            <div className="flex shrink-0 items-center gap-1">
                {projectId === null ? (
                    <AssistantAttachMenu
                        disabled={sending || uploadingMedia}
                        onInsertMention={() => composerRef.current?.insertMentionTrigger()}
                    />
                ) : (
                    <div ref={setMediaToolbar} className="flex items-center" />
                )}
                {workspace.sharedEnabled ? (
                    <SharedScopePill
                        mode={
                            conversationId && !workspace.newConversation
                                ? 'existing-private'
                                : 'draft'
                        }
                        scope={
                            conversationId && !workspace.newConversation
                                ? { kind: 'private' }
                                : workspace.newScope
                        }
                        projectId={projectId}
                        busy={sending}
                        onApply={scope => workspace.startConversation(scope)}
                    />
                ) : null}
            </div>
            <div className="flex min-w-0 items-center justify-end gap-1">
                {connections.length > 0 ? (
                    <div className="flex min-w-0 items-center">
                        <AssistantModelPicker
                            connections={connections}
                            connectionId={activeConnectionId}
                            modelId={activeModelId}
                            reasoningLevel={activeReasoningLevel}
                            disabled={state.running || changingModel || sending}
                            onSelectModel={selection => void pickModel(selection)}
                            onSelectReasoning={level => void pickReasoning(level)}
                        />
                    </div>
                ) : null}
                {showUsageWidget && state.usage ? (
                    <div className="flex shrink-0 items-center @max-[300px]/composer:hidden">
                        <AssistantContextWidget usage={state.usage} />
                    </div>
                ) : null}
                <AssistantDictation
                    transcription={transcription}
                    projectId={projectId}
                    disabled={sending || uploadingMedia}
                    onError={setDictationError}
                    onText={text => composerRef.current?.insertText(text)}
                />
                <div className="flex shrink-0 items-center">
                    {state.running ? (
                        <IconButton
                            type="button"
                            size="icon"
                            label={m.assistant_stop()}
                            onClick={() => {
                                stopped.current = true
                                void post(scoped('/api/assistant/stop'))
                            }}
                            className="rounded-md bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground">
                            <StopIcon aria-hidden="true" className="size-4" />
                        </IconButton>
                    ) : (
                        <IconButton
                            type="submit"
                            size="icon"
                            label={m.assistant_send()}
                            disabled={
                                sending ||
                                uploadingMedia ||
                                disabledModel ||
                                changingModel ||
                                draft.trim().length === 0
                            }
                            className="rounded-md bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground disabled:opacity-35">
                            <ArrowUpIcon aria-hidden="true" className="size-4" />
                        </IconButton>
                    )}
                </div>
            </div>
        </div>
    )

    // Beside the image editor there is no room for it, and it would open behind.
    const showBrowser = workspace.browserEnabled && browserLabsEnabled && openDesign === undefined

    const reduceMotion = useReducedMotion()
    const surface = useMemo(() => ({ openDesign }), [openDesign])
    return (
        <InsideAssistantProvider value={surface}>
            <MotionLazy>
                <MotionConfig
                    transition={{ layout: { duration: reduceMotion ? 0 : 0.18, ease: 'easeOut' } }}>
                    <section
                        aria-label={m.assistant_title()}
                        data-assistant-docked={
                            workspace.assistant && openDesign === undefined ? undefined : 'true'
                        }
                        className={cn(
                            'group/panel flex h-full min-h-0 min-w-0 flex-col',
                            paneSurfaceClass
                        )}>
                        <header className="flex items-center justify-between gap-2 px-4 py-3">
                            <h1 className="min-w-0 truncate text-sm font-semibold">
                                {active?.title || m.assistant_title()}
                            </h1>
                            {showBrowser || controls || isInExtensionPanel() ? (
                                <div className="flex shrink-0 items-center gap-1">
                                    {/* The list of conversations is behind the menu there. */}
                                    {isInExtensionPanel() && state.entries.length > 0 ? (
                                        <IconButton
                                            type="button"
                                            variant="ghost"
                                            size="icon-sm"
                                            label={m.assistant_new_conversation()}
                                            onClick={() => {
                                                workspace.startConversation()
                                                composerRef.current?.focus()
                                            }}>
                                            <AddIcon aria-hidden="true" />
                                        </IconButton>
                                    ) : null}
                                    {showBrowser && visible && projectId !== null ? (
                                        workspace.tablet && workspace.assistant ? (
                                            <div
                                                role="group"
                                                aria-label={m.browser_tabs_label()}
                                                className="flex rounded-lg bg-surface-inset p-0.5">
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="ghost"
                                                    aria-pressed={
                                                        !workspace.browserOpen ||
                                                        workspace.browserSurface === 'conversation'
                                                    }
                                                    className="h-7 rounded-md px-2.5 aria-pressed:bg-surface-raised aria-pressed:shadow-sm"
                                                    onClick={() =>
                                                        workspace.setBrowserSurface('conversation')
                                                    }>
                                                    {m.browser_surface_conversation()}
                                                </Button>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="ghost"
                                                    aria-pressed={
                                                        workspace.browserOpen &&
                                                        workspace.browserSurface === 'browser'
                                                    }
                                                    className="h-7 rounded-md px-2.5 aria-pressed:bg-surface-raised aria-pressed:shadow-sm"
                                                    onClick={() => {
                                                        workspace.openBrowser('person')
                                                        workspace.setBrowserSurface('browser')
                                                    }}>
                                                    {m.browser_surface_browser()}
                                                </Button>
                                            </div>
                                        ) : (
                                            <IconButton
                                                label={m.assistant_browser_title()}
                                                variant={
                                                    workspace.browserOpen ? 'secondary' : 'ghost'
                                                }
                                                size="icon-sm"
                                                aria-pressed={workspace.browserOpen}
                                                className="relative"
                                                onClick={() =>
                                                    workspace.browserOpen
                                                        ? workspace.closeBrowser()
                                                        : workspace.openBrowser('person')
                                                }>
                                                <GlobalIcon aria-hidden="true" />
                                                {workspace.agentBrowserActive &&
                                                !workspace.browserOpen ? (
                                                    <span
                                                        aria-hidden="true"
                                                        className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-primary"
                                                    />
                                                ) : null}
                                            </IconButton>
                                        )
                                    ) : null}
                                    {controls}
                                </div>
                            ) : null}
                        </header>
                        <div
                            ref={transcript}
                            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
                            onScroll={event => {
                                const element = event.currentTarget
                                if (visible)
                                    readingPosition.current =
                                        element.scrollHeight -
                                            element.scrollTop -
                                            element.clientHeight <
                                        16
                                            ? Infinity
                                            : element.scrollTop
                            }}>
                            <div className="mx-auto max-w-[46rem] px-4 py-5 sm:px-6" role="log">
                                {state.entries.length === 0 &&
                                state.partial === '' &&
                                !workspace.working ? (
                                    <AssistantWelcome
                                        onSuggest={text => {
                                            setDraft(text)
                                            composerRef.current?.focus()
                                        }}
                                    />
                                ) : null}
                                <motion.ol layout className="flex flex-col gap-3">
                                    {transcriptRows.map((row, index) => {
                                        if ('kind' in row) {
                                            return (
                                                <motion.li layout key={row.id} className="min-w-0">
                                                    <AssistantReasoningBlock
                                                        reasoning={row.reasoning}
                                                        reasoningTruncated={row.reasoningTruncated}
                                                        reasoningDurationMs={
                                                            row.reasoningDurationMs
                                                        }
                                                    />
                                                </motion.li>
                                            )
                                        }
                                        if ('call' in row) {
                                            const { call, count, status } = row
                                            return (
                                                <AssistantToolRow
                                                    // Some model servers number their calls from
                                                    // zero in every answer.
                                                    key={`${call.id}:${index}`}
                                                    name={call.name}
                                                    label={actionLabel(call.name)}
                                                    isReadTool={readTools.has(call.name)}
                                                    count={count}
                                                    formattedCount={formatNumber(count, locale)}
                                                    status={status}
                                                />
                                            )
                                        }
                                        const { entry } = row
                                        const movedTo = projectChanges.before.get(entry.id)
                                        return (
                                            <Fragment key={entry.id}>
                                                {movedTo === undefined ? null : (
                                                    <AssistantProjectChange projectId={movedTo} />
                                                )}
                                                <EntryRow
                                                    entry={entry}
                                                    projectId={projectId}
                                                    choice={
                                                        choices.get(entry.id) ??
                                                        (acceptedChoice &&
                                                        acceptedChoice.conversationId ===
                                                            conversationId &&
                                                        acceptedChoice.entryId === entry.id
                                                            ? acceptedChoice.option
                                                            : undefined)
                                                    }
                                                    choiceDisabled={
                                                        state.running ||
                                                        sending ||
                                                        disabledModel ||
                                                        latestReplyOrChoice?.id !== entry.id
                                                    }
                                                    onChoose={option =>
                                                        void send(undefined, {
                                                            entryId: entry.id,
                                                            option,
                                                        })
                                                    }
                                                    onUndoMemory={async callId =>
                                                        (
                                                            await post(
                                                                scoped(
                                                                    '/api/assistant/memory-undo'
                                                                ),
                                                                {
                                                                    callId,
                                                                }
                                                            )
                                                        ).ok
                                                    }
                                                />
                                            </Fragment>
                                        )
                                    })}
                                    <AssistantLiveActivity
                                        running={state.running}
                                        pendingSendStartedAt={workspace.pendingSendStartedAt}
                                        activity={state.activity}
                                        clockOffsetMs={state.clockOffsetMs}
                                        reasoningPartial={state.reasoningPartial}
                                        partial={state.partial}
                                    />
                                    {state.partial === '' ? null : (
                                        <motion.li layout={false}>
                                            <AssistantMarkdown text={state.partial} />
                                        </motion.li>
                                    )}
                                    <AssistantAnswerActivity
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
                                    {projectChanges.next === undefined || state.running ? null : (
                                        <AssistantProjectChange projectId={projectChanges.next} />
                                    )}
                                </motion.ol>

                                {state.approvals.map(approval =>
                                    isMemoryApproval(approval) ? (
                                        <MemoryApprovalCard
                                            key={approval.callId}
                                            approval={approval}
                                            preferences={<AssistantMemoryPreferencesButton />}
                                            onDecide={async (allow, edits) => {
                                                const response = await post(
                                                    scoped('/api/assistant/approvals'),
                                                    { callId: approval.callId, allow, ...edits }
                                                )
                                                if (!response.ok) throw new Error('approval failed')
                                            }}
                                        />
                                    ) : (
                                        <ApprovalCard
                                            key={approval.callId}
                                            approval={approval}
                                            label={actionLabel(approval.name)}
                                            renderOpen={href => <AssistantOpenButton href={href} />}
                                            onDecide={allow =>
                                                void post(scoped('/api/assistant/approvals'), {
                                                    callId: approval.callId,
                                                    allow,
                                                })
                                            }
                                        />
                                    )
                                )}

                                {state.failure === null || state.running ? null : (
                                    <div className="mt-3 flex flex-wrap items-center gap-3">
                                        <AssistantGesture gesture="failed" className="-me-0.5" />
                                        <p className="text-sm text-destructive-foreground">
                                            {failureMessage(state.failure)}
                                        </p>
                                        {lastQuestion === undefined ? null : (
                                            <Button
                                                disabled={sending || changingModel || disabledModel}
                                                onClick={() =>
                                                    void send(undefined, undefined, lastQuestion)
                                                }
                                                size="sm"
                                                type="button"
                                                variant="outline">
                                                {m.common_retry()}
                                            </Button>
                                        )}
                                        {/* The question again, to somebody who can answer it. */}
                                        {lastQuestion === undefined ||
                                        !assistantModelUnavailable(state.failure)
                                            ? null
                                            : assistantAlternatives(
                                                  connections,
                                                  activeConnectionId
                                              ).map(({ connectionId, provider, model }) => (
                                                  <Button
                                                      key={connectionId}
                                                      disabled={sending || changingModel}
                                                      onClick={() =>
                                                          void pickModel({
                                                              connectionId,
                                                              model: model.id,
                                                          }).then(picked =>
                                                              picked
                                                                  ? send(
                                                                        undefined,
                                                                        undefined,
                                                                        lastQuestion
                                                                    )
                                                                  : undefined
                                                          )
                                                      }
                                                      size="sm"
                                                      type="button"
                                                      variant="outline">
                                                      <bdi>{modelLabel(model, provider)}</bdi>
                                                  </Button>
                                              ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <div>
                            {showBrowser &&
                            workspace.mobile &&
                            workspace.agentBrowserActive &&
                            !workspace.browserOpen &&
                            projectId !== null ? (
                                <div
                                    role="status"
                                    className="mx-auto flex max-w-[46rem] items-center justify-between gap-2 px-4 pb-2 text-sm text-muted-foreground sm:px-6">
                                    <span className="min-w-0 truncate">
                                        {m.browser_agent_using()}
                                    </span>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="secondary"
                                        onClick={() => workspace.openBrowser('person')}>
                                        {m.browser_show()}
                                    </Button>
                                </div>
                            ) : null}
                            <form
                                data-assistant-composer
                                className="relative mx-auto max-w-[46rem] px-3 pt-1 pb-3 sm:px-6 sm:pb-4"
                                onSubmit={event => void send(event)}>
                                {disabledModel ? (
                                    <div className="mb-2 flex flex-wrap items-center gap-2">
                                        <p className="text-sm">
                                            {m.assistant_model_disabled({ model: active.model })}{' '}
                                            {m.assistant_model_disabled_choose()}
                                        </p>
                                        {defaultModel ? (
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                disabled={changingModel}
                                                onClick={() =>
                                                    void pickModel({
                                                        connectionId: defaultConnectionId,
                                                        model: defaultModel,
                                                    })
                                                }>
                                                {m.assistant_use_default({ model: defaultModel })}
                                            </Button>
                                        ) : null}
                                    </div>
                                ) : null}
                                {projectId === null ? null : (
                                    <>
                                        <input
                                            ref={deviceFileInputRef}
                                            type="file"
                                            multiple
                                            tabIndex={-1}
                                            aria-hidden="true"
                                            className="sr-only"
                                            onChange={event => {
                                                const files = Array.from(
                                                    event.currentTarget.files ?? []
                                                )
                                                if (files.length > 0)
                                                    composerRef.current?.uploadFiles(files)
                                                event.currentTarget.value = ''
                                            }}
                                        />
                                        <div
                                            data-assistant-attachments
                                            className="[&_[data-media-picker]]:p-0">
                                            <MediaAttachmentPicker
                                                variant="publication-new-inline"
                                                scopeId={`assistant:${conversationId ?? 'new'}`}
                                                triggerContainer={mediaToolbar}
                                                renderTrigger={({
                                                    disabled: pickerDisabled,
                                                    onOpenLibrary,
                                                }) => (
                                                    <AssistantAttachMenu
                                                        disabled={
                                                            pickerDisabled ||
                                                            sending ||
                                                            uploadingMedia
                                                        }
                                                        onOpenLibrary={onOpenLibrary}
                                                        onUploadFromDevice={() =>
                                                            deviceFileInputRef.current?.click()
                                                        }
                                                        onInsertMention={() =>
                                                            composerRef.current?.insertMentionTrigger()
                                                        }
                                                    />
                                                )}
                                                attachmentShortcut={false}
                                                projectId={projectId}
                                                value={emptyMediaSelections}
                                                onAssetsChange={assets => {
                                                    for (const item of assets)
                                                        mediaNames.current.set(
                                                            item.asset.id,
                                                            item.asset.originalFilename
                                                        )
                                                }}
                                                onChange={selections => {
                                                    if (selections.length === 0) return
                                                    composerRef.current?.insertMedia(
                                                        selections.map(
                                                            (selection): AssistantReference => ({
                                                                kind: 'media',
                                                                projectId,
                                                                id: selection.assetId,
                                                                title:
                                                                    mediaNames.current.get(
                                                                        selection.assetId
                                                                    ) ??
                                                                    m.assistant_reference_media(),
                                                            })
                                                        )
                                                    )
                                                }}
                                                showAccessibilityText={false}
                                            />
                                        </div>
                                    </>
                                )}
                                <AssistantMentionComposer
                                    value={draft}
                                    projectId={projectId}
                                    imageGenerationEnabled={imageGenerationLabsEnabled}
                                    scopeKey={conversationId ?? ''}
                                    onChange={next => {
                                        setDraft(next)
                                        setDictationError(undefined)
                                        setMediaError(undefined)
                                    }}
                                    onSend={() => void send()}
                                    onMediaError={setMediaError}
                                    onUploadingChange={setUploadingMedia}
                                    composerRef={composerRef}
                                    footer={composerToolbar}
                                />
                                {state.approvals.length > 0 ? (
                                    <p
                                        role="status"
                                        className="mt-2 px-1 text-sm text-muted-foreground">
                                        {m.assistant_waits_decision_message()}
                                    </p>
                                ) : null}
                                {sendError || dictationError || mediaError ? (
                                    <p
                                        role="alert"
                                        className="mt-2 px-1 text-sm text-destructive-foreground">
                                        {mediaError ?? dictationError ?? sendError}
                                    </p>
                                ) : null}
                            </form>
                        </div>
                    </section>
                </MotionConfig>
            </MotionLazy>
        </InsideAssistantProvider>
    )
}

/** One quiet line where a conversation moves to another project. */
function AssistantProjectChange({ projectId }: { readonly projectId: string }) {
    const project = useDashboardGlobal().projects.find(candidate => candidate.id === projectId)
    if (project === undefined) return null
    return (
        <motion.li
            layout
            className="py-1 text-center text-xs text-muted-foreground"
            data-assistant-project-change={projectId}>
            {m.assistant_project_now_label({ project: project.name })}
        </motion.li>
    )
}

function EntryRow({
    entry,
    projectId,
    choice,
    choiceDisabled,
    onChoose,
    onUndoMemory,
}: {
    readonly entry: EntryView
    readonly projectId: string | null
    readonly choice?: string
    readonly choiceDisabled: boolean
    readonly onChoose: (option: string) => void
    readonly onUndoMemory: (callId: string) => Promise<boolean>
}) {
    const openDesign = useInsideAssistant()?.openDesign
    if (entry.block?.kind === 'memory-saved' || entry.block?.kind === 'guideline-saved') {
        const callId = entry.toolCallId
        return (
            <motion.li layout className="min-w-0">
                <AssistantMemorySaved
                    block={entry.block}
                    preferences={
                        entry.block.kind === 'memory-saved' ? (
                            <AssistantMemoryPreferencesButton />
                        ) : undefined
                    }
                    onUndo={() =>
                        callId === undefined ? Promise.resolve(false) : onUndoMemory(callId)
                    }
                />
            </motion.li>
        )
    }
    // The page beside the conversation shows it already.
    if (entry.block?.kind === 'image-design' && entry.block.designId === openDesign?.id) return null
    if (entry.block)
        return (
            <motion.li layout className="min-w-0">
                <AssistantBlockView
                    block={entry.block}
                    choice={choice}
                    disabled={choiceDisabled}
                    onChoose={onChoose}
                />
            </motion.li>
        )
    if (entry.role === 'user') {
        return (
            <motion.li
                layout
                data-assistant-message={entry.id}
                tabIndex={-1}
                className="ms-8 flex flex-col items-end gap-1.5 self-end">
                <AssistantUserMessage text={entry.text} />
            </motion.li>
        )
    }
    if (entry.role === 'tool')
        return entry.isError === true ? (
            <motion.li layout className="text-xs text-destructive-foreground">
                {m.assistant_action_failed({ action: entry.text.slice(0, 120) })}
            </motion.li>
        ) : null
    return (
        <motion.li layout className="group/answer" data-assistant-message={entry.id} tabIndex={-1}>
            <AssistantMarkdown text={displayAssistantReferences(entry.text)} />
            <div className="mt-1 flex items-center gap-1">
                <CopyAnswerButton text={displayAssistantReferences(entry.text)} />
                <ApplyToComposerButton
                    text={composerBridgeCandidateText(displayAssistantReferences(entry.text))}
                    projectId={projectId}
                />
            </div>
        </motion.li>
    )
}

/** Shown on hover and focus, and always on a touch screen, so answers stay calm to read. */
function CopyAnswerButton({ text }: { readonly text: string }) {
    const [copied, setCopied] = useState(false)
    useEffect(() => {
        if (!copied) return
        const timer = setTimeout(() => setCopied(false), 2_000)
        return () => clearTimeout(timer)
    }, [copied])
    return (
        <IconButton
            className="-ms-1.5 text-muted-foreground opacity-0 transition-opacity group-focus-within/answer:opacity-100 group-hover/answer:opacity-100 pointer-coarse:opacity-100"
            label={copied ? m.access_copied() : m.common_copy()}
            onClick={() => {
                void copyToClipboard(text).then(setCopied)
            }}
            size="icon-sm"
            variant="ghost">
            {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
        </IconButton>
    )
}

/** An empty conversation shows what can be asked. A press writes it; the person sends it. */
function AssistantWelcome({ onSuggest }: { readonly onSuggest: (text: string) => void }) {
    const tab = usePanelTab()
    const suggestions =
        tab === null
            ? [
                  m.assistant_suggest_week_label(),
                  m.assistant_suggest_attention_label(),
                  m.assistant_suggest_best_label(),
                  m.assistant_suggest_draft_label(),
              ]
            : [
                  m.assistant_suggest_page_write_label(),
                  m.assistant_suggest_page_reply_label(),
                  m.assistant_suggest_page_draft_label(),
              ]
    return (
        <div className="flex min-h-[min(60dvh,30rem)] flex-col items-center justify-center gap-6 text-center">
            <BotIcon aria-hidden="true" className="size-8 text-muted-foreground" />
            <p className="font-heading text-xl font-semibold text-balance">
                {tab === null
                    ? m.assistant_empty()
                    : m.assistant_empty_page_title({ site: tab.host })}
            </p>
            <ul
                aria-label={m.assistant_suggestions_label()}
                className="flex max-w-lg flex-wrap justify-center gap-2">
                {suggestions.map(text => (
                    <li key={text}>
                        <Button
                            className="h-auto min-h-9 rounded-md whitespace-normal"
                            onClick={() => onSuggest(text)}
                            size="sm"
                            type="button"
                            variant="outline">
                            {text}
                        </Button>
                    </li>
                ))}
            </ul>
        </div>
    )
}

type MarkdownElement = NonNullable<ExtraProps['node']>
type MarkdownRoot = Extract<NonNullable<Parameters<AllowElement>[2]>, { type: 'root' }>

function placeAssistantActions(origin: string) {
    function actions(links: Set<string>): MarkdownElement {
        return {
            type: 'element',
            tagName: 'div',
            properties: {
                className: ['mt-2', 'mb-3', 'last:mb-0', 'flex', 'flex-wrap', 'gap-2'],
                dataAssistantActions: true,
            },
            children: [...links].map(href => ({
                type: 'element',
                tagName: 'a',
                properties: { href, dataAssistantAction: true },
                children: [],
            })),
        }
    }

    function visit(parent: MarkdownElement | MarkdownRoot, links: Set<string>) {
        for (let index = 0; index < parent.children.length; index++) {
            const child = parent.children[index]
            if (child?.type !== 'element') continue
            const href = child.properties.href
            if (child.tagName === 'a' && typeof href === 'string') {
                const studioHref = studioAnswerLink(href, origin)
                if (studioHref !== null) {
                    links.add(studioHref)
                    child.tagName = 'span'
                    child.properties = {}
                }
                continue
            }
            if (child.tagName === 'p' || child.tagName === 'li' || /^h[1-6]$/.test(child.tagName)) {
                const localLinks = new Set<string>()
                visit(child, localLinks)
                if (localLinks.size === 0) continue
                if (child.tagName === 'li') child.children.push(actions(localLinks))
                else parent.children.splice(++index, 0, actions(localLinks))
            } else {
                visit(child, links)
            }
        }
    }

    return (tree: MarkdownRoot) => {
        const links = new Set<string>()
        visit(tree, links)
        if (links.size > 0) tree.children.push(actions(links))
    }
}

function AssistantMarkdown({ text }: { readonly text: string }) {
    const workspace = useAssistantWorkspace()
    return (
        <div
            dir="auto"
            className="min-w-0 break-words text-sm leading-6 [&_p+p]:mt-3 [&_ul]:list-disc [&_ol]:list-decimal [&_ol,&_ul]:ps-5 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_code]:font-mono [&_blockquote]:my-3 [&_blockquote]:rounded-md [&_blockquote]:bg-surface-inset/60 [&_blockquote]:px-4 [&_blockquote]:py-2.5 [&_li+li]:mt-1 [&_ol]:my-3 [&_ul]:my-3 [&_:is(h1,h2,h3,h4)]:mt-5 [&_:is(h1,h2,h3,h4)]:mb-2 [&_:is(h1,h2,h3,h4)]:font-semibold [&>:first-child]:mt-0">
            <Markdown
                {...assistantMarkdownOptions}
                rehypePlugins={[[placeAssistantActions, window.location.origin]]}
                components={{
                    // A wide table scrolls on its own; the conversation never does.
                    table: ({ children }) => (
                        <div className="my-3 overflow-x-auto rounded-md bg-surface-raised">
                            <table className="w-full text-start text-[13px] leading-5 [&_:is(td,th)]:px-3 [&_:is(td,th)]:py-2 [&_:is(td,th)]:text-start [&_:is(td,th)]:align-top [&_th]:font-medium [&_th]:text-muted-foreground [&_tbody_tr]:border-t [&_tbody_tr]:border-border/60">
                                {children}
                            </table>
                        </div>
                    ),
                    a: ({ href, children, node }) => {
                        if (href && node?.properties.dataAssistantAction)
                            return <AssistantOpenButton href={href} />
                        return (
                            <AssistantMarkdownLink
                                href={href}
                                origin={window.location.origin}
                                onOpenStudio={workspace.openBeside}
                                openLabel={
                                    workspace.mobile
                                        ? m.assistant_open_page()
                                        : m.assistant_open_beside()
                                }>
                                {children}
                            </AssistantMarkdownLink>
                        )
                    },
                }}>
                {linkStudioPaths(text)}
            </Markdown>
        </div>
    )
}
