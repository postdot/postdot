import {
    assistantDisplayToolNames,
    displayAssistantReferences,
    parseAssistantLocalTime,
    parseAssistantReferences,
    splitAssistantAttachments,
    withAssistantAttachments,
    type AssistantReference,
} from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { useQuery } from '@tanstack/react-query'
import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import Markdown from 'react-markdown'

import { AssistantBlockView, AssistantOpenButton } from '@/components/assistant-block'
import { AssistantDictation } from '@/components/assistant-dictation'
import { AssistantMarkdownLink } from '@/components/assistant-markdown-link'
import { AssistantMentionComposer } from '@/components/assistant-mention-composer'
import { AssistantModelPicker } from '@/components/assistant-model-picker'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { ChannelAvatar } from '@/components/identity-visuals'
import { MediaAttachmentPicker } from '@/components/media-attachment-picker'
import { api, type Channel } from '@/lib/api'
import { assistantProjectPath } from '@/lib/assistant-block-navigation'
import type { EntryView, PanelState } from '@/lib/assistant-conversation'
import type { AssistantReasoningLevel } from '@/lib/assistant-history'
import { linkStudioPaths } from '@/lib/assistant-layout'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import { loadPostPublications } from '@/lib/post-publications'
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

export function AssistantConversation({
    projectId,
    visible,
    controls,
}: {
    readonly projectId: string | null
    readonly visible: boolean
    readonly controls?: React.ReactNode
}) {
    useLanguage()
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
                <div className="flex items-center gap-1">{controls}</div>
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
                        {state.entries.map(entry => (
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
                        ))}
                        {state.partial === '' ? null : (
                            <li>
                                <AssistantMarkdown text={state.partial} />
                            </li>
                        )}
                    </ol>

                    {state.approvals.map(approval => (
                        <ApprovalCard
                            key={approval.callId}
                            approval={approval}
                            onDecide={allow =>
                                void post(scoped('/api/assistant/approvals'), {
                                    callId: approval.callId,
                                    allow,
                                })
                            }
                        />
                    ))}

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

const approvalPreviewLimit = 3
const approvalId = /^[A-Za-z0-9_-]{1,100}$/

interface ApprovalPublication {
    readonly id: string
    readonly title: string | null
    readonly channelName: string
    readonly channel?: Channel
    readonly scheduledAt: number | null
}

async function loadApprovalDetails(
    projectId: string,
    attachMedia: boolean,
    ids: string[],
    media: string[]
) {
    if (attachMedia) {
        const postId = ids[0]!
        const [{ post }, publications, { channels }, assets] = await Promise.all([
            api.getPost(projectId, postId),
            loadPostPublications(projectId, postId),
            api.listChannels(projectId),
            Promise.all(
                media.slice(0, approvalPreviewLimit).map(id => api.getMedia(projectId, id))
            ),
        ])
        return {
            postTitle: post.title ?? '',
            mediaNames: assets.map(({ asset }) => asset.originalFilename),
            count: publications.length,
            publications: publications.slice(0, approvalPreviewLimit).map(publication => ({
                id: publication.id,
                title: publication.postTitle,
                channelName: publication.channelName,
                channel: channels.find(channel => channel.id === publication.channelId),
                scheduledAt: publication.scheduledAt,
            })) satisfies ApprovalPublication[],
        }
    }
    const publications: ApprovalPublication[] = await Promise.all(
        ids.slice(0, approvalPreviewLimit).map(async id => {
            const { editor } = await api.getPublicationEditor(projectId, id)
            return {
                id,
                title: editor.post.title,
                channelName: editor.channel.name,
                channel: editor.channel,
                scheduledAt: editor.publication.scheduledAt,
            }
        })
    )
    return { postTitle: null, mediaNames: [], count: ids.length, publications }
}

function approvalMediaIds(values: unknown, projectId: string | undefined) {
    if (!Array.isArray(values) || values.length === 0) return null
    const ids = new Set<string>()
    for (const value of values) {
        if (typeof value !== 'string') return null
        const [reference] = parseAssistantReferences(value)
        if (reference && (reference.kind !== 'media' || reference.projectId !== projectId)) {
            return null
        }
        const id = reference?.id ?? value.trim()
        if (!approvalId.test(id)) return null
        ids.add(id)
    }
    return [...ids]
}

function ApprovalCard({
    approval,
    onDecide,
}: {
    readonly approval: PanelState['approvals'][number]
    readonly onDecide: (allow: boolean) => void
}) {
    const args = approval.arguments
    const projectName = typeof args.project === 'string' ? args.project.trim() : ''
    const attachMedia = approval.name === 'attach_media'
    const rawIds = attachMedia
        ? [args.post]
        : Array.isArray(args.publications)
          ? args.publications
          : [args.publication]
    const ids = [...new Set(rawIds.flatMap(id => (typeof id === 'string' ? [id.trim()] : [])))]
    const validIds =
        ids.length > 0 && rawIds.every(id => typeof id === 'string' && approvalId.test(id.trim()))
    const projects = useQuery({
        queryKey: ['assistant-approval-projects'],
        queryFn: () => api.listProjects(),
        enabled: projectName !== '',
    })
    const available = projects.data?.projects ?? []
    const matches = available.filter(item => item.name.toLowerCase() === projectName.toLowerCase())
    const project =
        available.find(item => item.id === projectName) ??
        (matches.length === 1 ? matches[0] : undefined)
    const projectId = project?.id
    const media = attachMedia ? approvalMediaIds(args.media, projectId) : []
    const details = useQuery({
        queryKey: ['assistant-approval-details', projectId, approval.name, ids, media],
        queryFn: () => loadApprovalDetails(projectId!, attachMedia, ids, media ?? []),
        enabled: !!projectId && validIds && media !== null,
    })
    const data = details.isSuccess ? details.data : undefined
    const awaitingDetails = projects.isLoading || details.isLoading
    const time =
        typeof args.time === 'string' && project
            ? parseAssistantLocalTime(args.time, project.timeZone)
            : null
    const canApprove =
        data !== undefined && (approval.name !== 'schedule_publications' || time !== null)
    const url =
        approval.name === 'mark_published' && typeof args.url === 'string' ? args.url.trim() : ''
    const href =
        projectId && validIds
            ? assistantProjectPath(
                  projectId,
                  attachMedia
                      ? `posts/${ids[0]}`
                      : ids.length === 1
                        ? `publications/${ids[0]}`
                        : 'queue',
                  !attachMedia && ids.length > 1 ? { view: 'channels' } : {}
              )
            : undefined
    return (
        <section
            aria-label={m.assistant_approval_title()}
            className="mt-4 rounded-md border border-border bg-surface-raised p-3">
            <h3 className="text-sm font-medium">{m.assistant_approval_title()}</h3>
            <p className="mt-1 text-sm">{actionLabel(approval.name)}</p>
            {project ? (
                <p className="text-sm break-words text-muted-foreground">
                    {m.nav_project()}
                    {' · '}
                    <bdi>{project.name}</bdi>
                </p>
            ) : null}
            {data ? (
                <div className="mt-2 space-y-1 text-sm break-words">
                    {data.postTitle === null ? null : (
                        <p>{data.postTitle || m.search_untitled_post()}</p>
                    )}
                    {data.publications.length > 0 ? (
                        <ul className="space-y-1">
                            {data.publications.map(publication => (
                                <li key={publication.id} className="flex items-start gap-2">
                                    {publication.channel ? (
                                        <ChannelAvatar channel={publication.channel} size="xs" />
                                    ) : null}
                                    <div className="min-w-0">
                                        {attachMedia ? null : (
                                            <p>
                                                <bdi>
                                                    {publication.title || m.search_untitled_post()}
                                                </bdi>
                                            </p>
                                        )}
                                        <p className="text-muted-foreground">
                                            <bdi>{publication.channelName}</bdi>
                                            {publication.scheduledAt !== null &&
                                            time === null &&
                                            project
                                                ? ` · ${formatProjectDateTime(publication.scheduledAt, project.timeZone)} (${project.timeZone})`
                                                : null}
                                        </p>
                                    </div>
                                </li>
                            ))}
                            {data.count > approvalPreviewLimit ? (
                                <li className="text-muted-foreground">
                                    {m.assistant_approval_more({
                                        count: data.count - approvalPreviewLimit,
                                    })}
                                </li>
                            ) : null}
                        </ul>
                    ) : null}
                    {media && data.mediaNames.length > 0 ? (
                        <p className="text-muted-foreground">
                            {m.assistant_reference_media()}
                            {' · '}
                            {data.mediaNames.map((name, index) => (
                                <bdi key={media[index]}>
                                    {index > 0 ? ', ' : ''}
                                    {name}
                                </bdi>
                            ))}
                            {media.length > approvalPreviewLimit
                                ? ` ${m.assistant_approval_more({ count: media.length - approvalPreviewLimit })}`
                                : null}
                        </p>
                    ) : null}
                </div>
            ) : (
                <p className="text-sm text-muted-foreground" role="status">
                    {awaitingDetails ? m.common_loading() : m.assistant_approval_unavailable()}
                </p>
            )}
            {data && !canApprove ? (
                <p className="text-sm text-muted-foreground" role="status">
                    {m.assistant_approval_unavailable()}
                </p>
            ) : null}
            {time !== null && project ? (
                <p className="text-sm text-muted-foreground">
                    {m.assistant_new_time({
                        time: `${formatProjectDateTime(time, project.timeZone)} (${project.timeZone})`,
                    })}
                </p>
            ) : null}
            {url ? (
                <p className="text-sm break-all text-muted-foreground">
                    {m.assistant_approval_url()}
                    {' · '}
                    <bdi dir="ltr">{url}</bdi>
                </p>
            ) : null}
            {args.exceedCadence === true ? (
                <p className="text-sm text-muted-foreground">{m.assistant_over_limit()}</p>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
                <Button onClick={() => onDecide(true)} size="sm" disabled={!canApprove}>
                    {m.assistant_approve()}
                </Button>
                <Button onClick={() => onDecide(false)} size="sm" variant="outline">
                    {m.assistant_decline()}
                </Button>
                {href ? (
                    <div className="ml-auto">
                        <AssistantOpenButton href={href} />
                    </div>
                ) : null}
            </div>
        </section>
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
        <>
            {(entry.toolCalls ?? [])
                .filter(call => !assistantDisplayToolNames.some(name => name === call.name))
                .map(call => (
                    <li className="text-xs text-muted-foreground" key={call.id}>
                        {readTools.has(call.name)
                            ? m.assistant_used({ action: actionLabel(call.name) })
                            : m.assistant_did({ action: actionLabel(call.name) })}
                    </li>
                ))}
            {entry.text === '' ? null : (
                <li>
                    <AssistantMarkdown text={displayAssistantReferences(entry.text)} />
                </li>
            )}
        </>
    )
}

function AssistantMarkdown({ text }: { readonly text: string }) {
    const workspace = useAssistantWorkspace()
    return (
        <div className="min-w-0 break-words text-sm leading-6 [&_p+p]:mt-3 [&_ul]:list-disc [&_ol]:list-decimal [&_ol,&_ul]:pl-5 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_code]:font-mono">
            <Markdown
                skipHtml
                disallowedElements={['img']}
                components={{
                    a: ({ href, children }) => (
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
                    ),
                }}>
                {linkStudioPaths(text)}
            </Markdown>
        </div>
    )
}
