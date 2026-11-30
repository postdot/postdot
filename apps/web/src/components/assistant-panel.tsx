import {
    displayAssistantReferences,
    splitAssistantAttachments,
    withAssistantAttachments,
    type AssistantReference,
} from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import {
    Popover,
    PopoverContent,
    PopoverTitle,
    PopoverTrigger,
} from '@postdot/ui/components/popover'
import { ChartIcon } from '@solar-icons/react/linear/chart'
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { useQuery } from '@tanstack/react-query'
import { useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import Markdown, { type AllowElement, type ExtraProps } from 'react-markdown'

import { AssistantBlockView, AssistantOpenButton } from '@/components/assistant-block'
import { AssistantDictation } from '@/components/assistant-dictation'
import { AssistantMentionComposer } from '@/components/assistant-mention-composer'
import { AssistantModelPicker } from '@/components/assistant-model-picker'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { MediaAttachmentPicker } from '@/components/media-attachment-picker'
import { api } from '@/lib/api'
import { assistantProjectPath } from '@/lib/assistant-block-navigation'
import {
    assistantTranscriptRows,
    type AssistantUsage,
    type EntryView,
} from '@/lib/assistant-conversation'
import type { AssistantReasoningLevel } from '@/lib/assistant-history'
import { linkStudioPaths, studioAnswerLink } from '@/lib/assistant-layout'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const actionLabels: Record<string, () => string> = {
    read_reference: m.assistant_references,
    list_projects: m.assistant_action_list_projects,
    list_channels: m.assistant_action_list_channels,
    list_publications: m.assistant_action_list_publications,
    list_manual_due: m.assistant_action_list_manual_due,
    read_publication: m.assistant_action_read_publication,
    search: m.assistant_action_search,
    create_draft: m.assistant_action_create_draft,
    attach_media: m.assistant_action_attach_media,
    schedule_publications: m.assistant_action_schedule_publications,
    cancel_publications: m.assistant_action_cancel_publications,
    mark_published: m.assistant_action_mark_published,
    retry_failed: m.assistant_action_retry_failed,
    delete_draft: m.assistant_action_delete_draft,
}

const actionLabel = (name: string) => actionLabels[name]?.() ?? name
const readTools = new Set([
    'list_projects',
    'list_channels',
    'list_publications',
    'list_manual_due',
    'read_publication',
    'search',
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

function ConversationUsage({ usage }: { readonly usage: AssistantUsage }) {
    const { locale } = useLanguage()
    const format = new Intl.NumberFormat(locale)
    const { contextWindow, contextTokens, compactedAt } = usage
    const fill =
        contextWindow && contextTokens !== null
            ? Math.min(100, (100 * contextTokens) / contextWindow)
            : null
    return (
        <Popover>
            <PopoverTrigger
                render={
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={m.assistant_usage_title()}
                    />
                }>
                <ChartIcon aria-hidden="true" className="size-4" />
            </PopoverTrigger>
            <PopoverContent align="end" className="w-64 max-w-[calc(100vw-1.5rem)]">
                <PopoverTitle className="text-sm">{m.assistant_usage_title()}</PopoverTitle>
                <dl className="mt-2 grid grid-cols-[1fr_auto] gap-1 text-sm tabular-nums">
                    <dt className="text-muted-foreground">{m.assistant_usage_input()}</dt>
                    <dd>{format.format(usage.input)}</dd>
                    <dt className="text-muted-foreground">{m.assistant_usage_output()}</dt>
                    <dd>{format.format(usage.output)}</dd>
                    <dt className="font-medium">{m.assistant_usage_total()}</dt>
                    <dd className="font-medium">{format.format(usage.total)}</dd>
                </dl>
                {fill !== null && contextWindow !== null && contextTokens !== null ? (
                    <div className="mt-3 border-t border-border pt-2 text-xs text-muted-foreground">
                        <p>{m.assistant_usage_context()}</p>
                        <meter
                            className="mt-1 block h-2 w-full appearance-none overflow-hidden rounded-full bg-surface-inset [&::-moz-meter-bar]:rounded-full [&::-moz-meter-bar]:bg-primary [&::-webkit-meter-bar]:border-0 [&::-webkit-meter-bar]:bg-surface-inset [&::-webkit-meter-optimum-value]:rounded-full [&::-webkit-meter-optimum-value]:bg-primary"
                            min={0}
                            max={100}
                            value={fill}
                            aria-label={m.assistant_usage_context()}
                            aria-valuetext={m.assistant_usage_context_fill({
                                used: format.format(contextTokens),
                                limit: format.format(contextWindow),
                            })}
                        />
                        <p>
                            {m.assistant_usage_context_fill({
                                used: format.format(contextTokens),
                                limit: format.format(contextWindow),
                            })}
                        </p>
                    </div>
                ) : null}
                {compactedAt === null ? null : (
                    <p className="mt-3 border-t border-border pt-2 text-xs text-muted-foreground">
                        {m.assistant_usage_compacted({
                            time: new Intl.DateTimeFormat(locale, {
                                dateStyle: 'medium',
                                timeStyle: 'short',
                            }).format(compactedAt),
                        })}
                    </p>
                )}
            </PopoverContent>
        </Popover>
    )
}

export function AssistantConversation({
    projectId,
    visible,
    controls,
}: {
    readonly projectId: string | null
    readonly visible: boolean
    readonly controls?: React.ReactNode
}) {
    const { locale } = useLanguage()
    const workspace = useAssistantWorkspace()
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
    const [sendError, setSendError] = useState<string>()
    const [dictationError, setDictationError] = useState<string>()
    const [mediaToolbar, setMediaToolbar] = useState<HTMLDivElement | null>(null)
    const insertDictation = useRef<((text: string) => void) | null>(null)
    const mediaNames = useRef(new Map<string, string>())
    // Attachments belong to the project they were picked in; another project's stay unsent.
    const attachments = workspace.attachments.filter(
        reference => reference.kind === 'media' && reference.projectId === projectId
    )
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
        } catch {
            setSendError(m.assistant_history_error())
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
    const [sending, setSending] = useState(false)
    const [acceptedChoice, setAcceptedChoice] = useState<{
        conversationId: string
        entryId: string
        option: string
    }>()
    const sendingRef = useRef(false)
    const transcript = useRef<HTMLDivElement>(null)

    useLayoutEffect(() => {
        const element = transcript.current
        if (visible && element)
            element.scrollTop = Number.isFinite(readingPosition.current)
                ? readingPosition.current
                : element.scrollHeight
    }, [visible, readingPosition, state])

    async function send(event?: FormEvent, choice?: { entryId: string; option: string }) {
        event?.preventDefault()
        const text = choice?.option ?? withAssistantAttachments(draft.trim(), attachments)
        if (text.length === 0 || state.running || disabledModel || sendingRef.current) return
        setSendError(undefined)
        sendingRef.current = true
        setSending(true)
        try {
            const id = conversationId ?? (await workspace.createConversation())
            const response = await post(scoped('/api/assistant/messages', id), {
                text,
                ...(choice ? { choiceEntryId: choice.entryId } : {}),
                ...(projectId === null ? {} : { projectId }),
            })
            if (response.ok) {
                readingPosition.current = Infinity
                if (choice) setAcceptedChoice({ conversationId: id, ...choice })
                else workspace.clearDraft(id, draft, attachments)
                void workspace.refreshHistory()
            } else {
                setSendError(
                    response.status === 429 ? m.assistant_busy() : m.assistant_send_failed()
                )
                if (response.status === 409) await workspace.refreshStatus()
            }
        } catch {
            setSendError(m.assistant_send_failed())
        } finally {
            sendingRef.current = false
            setSending(false)
        }
    }

    const transcriptRows = useMemo(() => assistantTranscriptRows(state.entries), [state.entries])
    const formatCount = new Intl.NumberFormat(locale)
    const latestReplyOrChoice = state.entries.findLast(
        entry => entry.role === 'user' || entry.block?.kind === 'choices'
    )
    const choices = new Map(
        state.entries.flatMap(entry =>
            entry.choiceEntryId ? [[entry.choiceEntryId, entry.text] as const] : []
        )
    )

    return (
        <section
            aria-label={m.assistant_title()}
            className="flex h-full min-h-0 min-w-0 flex-col bg-surface-raised">
            <header className="flex items-center justify-between gap-2 border-b px-4 py-2">
                <h1 className="min-w-0 truncate text-sm font-semibold">
                    {active?.title || m.assistant_title()}
                </h1>
                <div className="flex shrink-0 items-center gap-1">
                    {state.usage && (state.usage.total > 0 || state.usage.compactedAt !== null) ? (
                        <ConversationUsage usage={state.usage} />
                    ) : null}
                    {controls}
                </div>
            </header>
            <div
                ref={transcript}
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
                onScroll={event => {
                    const element = event.currentTarget
                    if (visible)
                        readingPosition.current =
                            element.scrollHeight - element.scrollTop - element.clientHeight < 16
                                ? Infinity
                                : element.scrollTop
                }}>
                <div className="mx-auto max-w-[46rem] px-4 py-5 sm:px-6" role="log">
                    {state.entries.length === 0 && state.partial === '' ? (
                        <p className="text-sm text-muted-foreground">{m.assistant_empty()}</p>
                    ) : null}
                    <ol className="flex flex-col gap-3">
                        {transcriptRows.map(row => {
                            if ('call' in row) {
                                const { call, count } = row
                                const action = actionLabel(call.name)
                                return (
                                    <li key={call.id} className="text-xs text-muted-foreground">
                                        {readTools.has(call.name)
                                            ? m.assistant_used({ action })
                                            : m.assistant_did({ action })}
                                        {count > 1 ? ` · ${formatCount.format(count)}×` : null}
                                    </li>
                                )
                            }
                            const { entry } = row
                            return (
                                <EntryRow
                                    entry={entry}
                                    key={entry.id}
                                    choice={
                                        choices.get(entry.id) ??
                                        (acceptedChoice?.conversationId === conversationId &&
                                        acceptedChoice?.entryId === entry.id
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
                                        void send(undefined, { entryId: entry.id, option })
                                    }
                                />
                            )
                        })}
                        {state.partial === '' ? null : (
                            <li>
                                <AssistantMarkdown text={state.partial} />
                            </li>
                        )}
                    </ol>

                    {state.approvals.map(approval => {
                        const ids = approval.arguments.publications
                        const count = Array.isArray(ids) ? ids.length : null
                        // The assistant's tools take times as written in the project time zone.
                        const time =
                            typeof approval.arguments.time === 'string'
                                ? approval.arguments.time
                                : null
                        const overLimit = approval.arguments.exceedCadence === true
                        return (
                            <section
                                aria-label={m.assistant_approval_title()}
                                className="mt-4 rounded-md border border-border bg-surface-raised p-3"
                                key={approval.callId}>
                                <h3 className="text-sm font-medium">
                                    {m.assistant_approval_title()}
                                </h3>
                                <p className="mt-1 text-sm">{actionLabel(approval.name)}</p>
                                {count === null ? null : (
                                    <p className="text-sm text-muted-foreground">
                                        {m.assistant_publications_count({ count })}
                                    </p>
                                )}
                                {time === null ? null : (
                                    <p className="text-sm text-muted-foreground">
                                        {m.assistant_new_time({ time })}
                                    </p>
                                )}
                                {overLimit ? (
                                    <p className="text-sm text-muted-foreground">
                                        {m.assistant_over_limit()}
                                    </p>
                                ) : null}
                                <div className="mt-3 flex flex-wrap gap-2">
                                    <Button
                                        onClick={() =>
                                            void post(scoped('/api/assistant/approvals'), {
                                                callId: approval.callId,
                                                allow: true,
                                            })
                                        }
                                        size="sm">
                                        {m.assistant_approve()}
                                    </Button>
                                    <Button
                                        onClick={() =>
                                            void post(scoped('/api/assistant/approvals'), {
                                                callId: approval.callId,
                                                allow: false,
                                            })
                                        }
                                        size="sm"
                                        variant="outline">
                                        {m.assistant_decline()}
                                    </Button>
                                    <ApprovalOpenAction args={approval.arguments} />
                                </div>
                            </section>
                        )
                    })}

                    {state.failure === null || state.running ? null : (
                        <p className="mt-3 text-sm text-destructive">{m.assistant_failure()}</p>
                    )}
                </div>
            </div>

            <div className="border-t">
                <form
                    data-assistant-composer
                    className="mx-auto max-w-[46rem] p-3 sm:px-6"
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
                        <div data-assistant-attachments className="[&_[data-media-picker]]:p-0">
                            <MediaAttachmentPicker
                                variant="publication-new-inline"
                                scopeId={`assistant:${conversationId ?? 'new'}`}
                                triggerContainer={mediaToolbar}
                                attachmentShortcut={false}
                                projectId={projectId}
                                value={attachments.map(reference => ({ assetId: reference.id }))}
                                onAssetsChange={assets => {
                                    for (const item of assets)
                                        mediaNames.current.set(
                                            item.asset.id,
                                            item.asset.originalFilename
                                        )
                                }}
                                onChange={selections =>
                                    workspace.setAttachments([
                                        ...workspace.attachments.filter(
                                            reference =>
                                                reference.kind !== 'media' ||
                                                reference.projectId !== projectId
                                        ),
                                        ...selections.map((selection): AssistantReference => ({
                                            kind: 'media',
                                            projectId,
                                            id: selection.assetId,
                                            title:
                                                mediaNames.current.get(selection.assetId) ??
                                                attachments.find(
                                                    item => item.id === selection.assetId
                                                )?.title ??
                                                m.assistant_reference_media(),
                                        })),
                                    ])
                                }
                                showAccessibilityText={false}
                            />
                        </div>
                    )}
                    <AssistantMentionComposer
                        value={draft}
                        onChange={setDraft}
                        onSend={() => void send()}
                        insertRef={insertDictation}
                    />
                    {sendError || dictationError ? (
                        <p role="alert" className="mt-2 text-sm text-destructive">
                            {dictationError ?? sendError}
                        </p>
                    ) : null}
                    <div className="mt-2 flex items-end justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-1">
                            <div ref={setMediaToolbar} className="flex items-center" />
                            {transcription ? (
                                <AssistantDictation
                                    maxSeconds={transcription.maxSeconds}
                                    disabled={sending}
                                    onError={setDictationError}
                                    onText={text => insertDictation.current?.(text)}
                                />
                            ) : null}
                            {connections.length > 0 ? (
                                <AssistantModelPicker
                                    connections={connections}
                                    connectionId={activeConnectionId}
                                    modelId={activeModelId}
                                    reasoningLevel={activeReasoningLevel}
                                    disabled={state.running || changingModel || sending}
                                    onSelectModel={selection => void pickModel(selection)}
                                    onSelectReasoning={level => void pickReasoning(level)}
                                />
                            ) : null}
                            <span className="text-xs text-muted-foreground">
                                {state.running ? m.assistant_working() : null}
                            </span>
                        </div>
                        <div className="flex gap-2">
                            {state.running ? (
                                <Button
                                    onClick={() => void post(scoped('/api/assistant/stop'))}
                                    size="sm"
                                    type="button"
                                    variant="outline">
                                    {m.assistant_stop()}
                                </Button>
                            ) : (
                                <Button
                                    disabled={
                                        sending ||
                                        disabledModel ||
                                        changingModel ||
                                        (draft.trim().length === 0 && attachments.length === 0)
                                    }
                                    size="sm"
                                    type="submit">
                                    {m.assistant_send()}
                                </Button>
                            )}
                        </div>
                    </div>
                </form>
            </div>
        </section>
    )
}

function ApprovalOpenAction({ args }: { readonly args: Readonly<Record<string, unknown>> }) {
    const project = typeof args.project === 'string' ? args.project.trim() : ''
    const query = useQuery({
        queryKey: ['assistant-approval-projects'],
        queryFn: () => api.listProjects(),
        enabled: project !== '',
    })
    const projects = query.data?.projects ?? []
    const matches = projects.filter(item => item.name.toLowerCase() === project.toLowerCase())
    const projectId =
        projects.find(item => item.id === project)?.id ??
        (matches.length === 1 ? matches[0]?.id : undefined)
    const ids = Array.isArray(args.publications) ? args.publications : [args.publication]
    const id = ids[0]
    if (!projectId || typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) return null
    const href =
        ids.length === 1
            ? assistantProjectPath(projectId, `publications/${encodeURIComponent(id)}`)
            : assistantProjectPath(projectId, 'queue', { view: 'channels' })
    return (
        <div className="ml-auto">
            <AssistantOpenButton href={href} />
        </div>
    )
}

function EntryRow({
    entry,
    choice,
    choiceDisabled,
    onChoose,
}: {
    readonly entry: EntryView
    readonly choice?: string
    readonly choiceDisabled: boolean
    readonly onChoose: (option: string) => void
}) {
    if (entry.block)
        return (
            <li className="min-w-0">
                <AssistantBlockView
                    block={entry.block}
                    choice={choice}
                    disabled={choiceDisabled}
                    onChoose={onChoose}
                />
            </li>
        )
    if (entry.role === 'user') {
        const { text, attachments } = splitAssistantAttachments(entry.text)
        return (
            <li className="ml-8 flex flex-col items-end gap-1.5 self-end">
                {text === '' ? null : (
                    <span className="rounded-lg bg-muted px-3 py-2 text-sm whitespace-pre-wrap">
                        {displayAssistantReferences(text)}
                    </span>
                )}
                {attachments.length === 0 ? null : (
                    <ul
                        aria-label={m.assistant_attachments()}
                        className="flex flex-wrap justify-end gap-1.5">
                        {attachments.map(item => (
                            <li
                                key={item.id}
                                className="flex max-w-56 items-center gap-1.5 rounded-md border bg-surface-raised px-2 py-1 text-xs">
                                <GalleryIcon aria-hidden="true" className="size-3.5 shrink-0" />
                                <span className="truncate">{item.title}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </li>
        )
    }
    if (entry.role === 'tool')
        return entry.isError === true ? (
            <li className="text-xs text-destructive">
                {m.assistant_action_failed({ action: entry.text.slice(0, 120) })}
            </li>
        ) : null
    return (
        <li>
            <AssistantMarkdown text={displayAssistantReferences(entry.text)} />
        </li>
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
    return (
        <div className="min-w-0 break-words text-sm leading-6 [&_p+p]:mt-3 [&_ul]:list-disc [&_ol]:list-decimal [&_ol,&_ul]:pl-5 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_code]:font-mono">
            <Markdown
                skipHtml
                disallowedElements={['img']}
                rehypePlugins={[[placeAssistantActions, window.location.origin]]}
                components={{
                    a: ({ href, children, node }) => {
                        if (href && node?.properties.dataAssistantAction)
                            return <AssistantOpenButton href={href} />
                        return href ? (
                            <a href={href} className="text-primary underline" rel="noreferrer">
                                {children}
                            </a>
                        ) : (
                            <span>{children}</span>
                        )
                    },
                }}>
                {linkStudioPaths(text)}
            </Markdown>
        </div>
    )
}
