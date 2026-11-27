import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Textarea } from '@postdot/ui/components/textarea'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import Markdown from 'react-markdown'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import type { EntryView } from '@/lib/assistant-conversation'
import { linkStudioPaths, studioAnswerLink } from '@/lib/assistant-layout'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const actionLabels: Record<string, () => string> = {
    list_projects: m.assistant_action_list_projects,
    list_channels: m.assistant_action_list_channels,
    list_publications: m.assistant_action_list_publications,
    list_manual_due: m.assistant_action_list_manual_due,
    read_publication: m.assistant_action_read_publication,
    search: m.assistant_action_search,
    create_draft: m.assistant_action_create_draft,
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
    const { state, draft, setDraft, restartStream, readingPosition } = workspace
    const [sendFailed, setSendFailed] = useState(false)
    const [sending, setSending] = useState(false)
    const sendingRef = useRef(false)
    const transcript = useRef<HTMLDivElement>(null)

    useLayoutEffect(() => {
        const element = transcript.current
        if (visible && element)
            element.scrollTop = Number.isFinite(readingPosition.current)
                ? readingPosition.current
                : element.scrollHeight
    }, [visible, readingPosition, state])

    async function send(event?: FormEvent) {
        event?.preventDefault()
        const text = draft.trim()
        if (text.length === 0 || state.running || sendingRef.current) return
        setSendFailed(false)
        sendingRef.current = true
        setSending(true)
        try {
            const response = await post('/api/assistant/messages', {
                text,
                ...(projectId === null ? {} : { projectId }),
            })
            if (response.ok) {
                readingPosition.current = Infinity
                setDraft(current => (current === draft ? '' : current))
            } else setSendFailed(true)
        } catch {
            setSendFailed(true)
        } finally {
            sendingRef.current = false
            setSending(false)
        }
    }

    function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            void send()
        }
    }

    async function clear() {
        const response = await post('/api/assistant/history', undefined, 'DELETE')
        if (response.ok) restartStream()
    }

    return (
        <section
            aria-label={m.assistant_title()}
            className="flex h-full min-h-0 min-w-0 flex-col bg-surface-raised">
            <header className="flex items-center justify-between gap-2 border-b px-4 py-2">
                <h1 className="text-sm font-semibold">{m.assistant_title()}</h1>
                <div className="flex items-center gap-1">
                    {controls}
                    <IconButton
                        label={m.assistant_clear()}
                        onClick={() => void clear()}
                        size="icon-sm"
                        variant="ghost">
                        <TrashBinMinimalisticIcon aria-hidden="true" className="size-4" />
                    </IconButton>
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
                        {state.entries.map(entry => (
                            <EntryRow entry={entry} key={entry.id} />
                        ))}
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
                                className="mt-4 rounded-lg border border-border bg-surface-raised p-3"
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
                                <div className="mt-3 flex gap-2">
                                    <Button
                                        onClick={() =>
                                            void post('/api/assistant/approvals', {
                                                callId: approval.callId,
                                                allow: true,
                                            })
                                        }
                                        size="sm">
                                        {m.assistant_approve()}
                                    </Button>
                                    <Button
                                        onClick={() =>
                                            void post('/api/assistant/approvals', {
                                                callId: approval.callId,
                                                allow: false,
                                            })
                                        }
                                        size="sm"
                                        variant="outline">
                                        {m.assistant_decline()}
                                    </Button>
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
                    className="mx-auto max-w-[46rem] p-3 sm:px-6"
                    onSubmit={event => void send(event)}>
                    <Textarea
                        aria-label={m.assistant_placeholder()}
                        className="max-h-40 min-h-16 resize-none"
                        onChange={event => setDraft(event.target.value)}
                        onKeyDown={onKeyDown}
                        placeholder={m.assistant_placeholder()}
                        value={draft}
                    />
                    {sendFailed ? (
                        <p className="mt-2 text-sm text-destructive">{m.assistant_send_failed()}</p>
                    ) : null}
                    <div className="mt-2 flex items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">
                            {state.running ? m.assistant_working() : null}
                        </span>
                        <div className="flex gap-2">
                            {state.running ? (
                                <Button
                                    onClick={() => void post('/api/assistant/stop')}
                                    size="sm"
                                    type="button"
                                    variant="outline">
                                    {m.assistant_stop()}
                                </Button>
                            ) : (
                                <Button
                                    disabled={sending || draft.trim().length === 0}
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

function EntryRow({ entry }: { readonly entry: EntryView }) {
    if (entry.role === 'user')
        return (
            <li className="ml-8 self-end rounded-lg bg-muted px-3 py-2 text-sm whitespace-pre-wrap">
                {entry.text}
            </li>
        )
    if (entry.role === 'tool')
        return entry.isError === true ? (
            <li className="text-xs text-destructive">
                {m.assistant_action_failed({ action: entry.text.slice(0, 120) })}
            </li>
        ) : null
    return (
        <>
            {(entry.toolCalls ?? []).map(call => (
                <li className="text-xs text-muted-foreground" key={call.id}>
                    {readTools.has(call.name)
                        ? m.assistant_used({ action: actionLabel(call.name) })
                        : m.assistant_did({ action: actionLabel(call.name) })}
                </li>
            ))}
            {entry.text === '' ? null : (
                <li>
                    <AssistantMarkdown text={entry.text} />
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
                    a: ({ href, children }) => {
                        const studioHref = studioAnswerLink(href, window.location.origin)
                        if (studioHref) {
                            return (
                                <span>
                                    {children}{' '}
                                    <button
                                        type="button"
                                        className="cursor-pointer text-primary underline underline-offset-2"
                                        onClick={() => workspace.openBeside(studioHref)}>
                                        {workspace.mobile
                                            ? m.assistant_open_page()
                                            : m.assistant_open_beside()}
                                    </button>
                                </span>
                            )
                        }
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
