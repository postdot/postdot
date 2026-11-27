import { Button } from '@postdot/ui/components/button'
import {
    Sheet,
    SheetContent,
    SheetDescription,
    SheetHeader,
    SheetTitle,
} from '@postdot/ui/components/sheet'
import { Textarea } from '@postdot/ui/components/textarea'
import { StarsIcon } from '@solar-icons/react/linear/stars'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

import { ActionTooltip } from '@/components/action-tooltip'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/**
 * Spike (AI-708): the Studio assistant. The server keeps the conversation; this panel renders
 * the frames it streams (new messages, the answer being written, approval cards) and sends
 * the person's messages and decisions.
 */

interface ToolCallView {
    readonly id: string
    readonly name: string
    readonly arguments: Readonly<Record<string, unknown>>
}

interface EntryView {
    readonly id: string
    readonly role: 'user' | 'assistant' | 'tool'
    readonly text: string
    readonly toolCalls?: readonly ToolCallView[]
    readonly toolCallId?: string
    readonly isError?: boolean
}

interface ApprovalView {
    readonly callId: string
    readonly name: string
    readonly arguments: Readonly<Record<string, unknown>>
}

interface Frame {
    readonly entries?: readonly EntryView[]
    readonly partial?: { readonly reset: boolean; readonly append: string }
    readonly running?: boolean
    readonly approvals?: readonly ApprovalView[]
    readonly failure?: string | null
}

interface PanelState {
    readonly entries: readonly EntryView[]
    readonly partial: string
    readonly running: boolean
    readonly approvals: readonly ApprovalView[]
    readonly failure: string | null
}

const emptyState: PanelState = {
    entries: [],
    partial: '',
    running: false,
    approvals: [],
    failure: null,
}

function applyFrame(state: PanelState, frame: Frame): PanelState {
    return {
        entries:
            frame.entries === undefined
                ? state.entries
                : [...state.entries, ...frame.entries].toSorted(
                      (left, right) => Number(left.id) - Number(right.id)
                  ),
        partial:
            frame.partial === undefined
                ? state.partial
                : frame.partial.reset
                  ? frame.partial.append
                  : state.partial + frame.partial.append,
        running: frame.running ?? state.running,
        approvals: frame.approvals ?? state.approvals,
        failure: frame.failure === undefined ? state.failure : frame.failure,
    }
}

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

export function AssistantPanel({ projectId }: { readonly projectId: string | null }) {
    const status = useQuery({
        queryKey: ['assistant-status'],
        queryFn: async () => {
            const response = await fetch('/api/assistant', { credentials: 'same-origin' })
            if (!response.ok) return { enabled: false as const }
            return (await response.json()) as { enabled: boolean; model?: string }
        },
        staleTime: 5 * 60_000,
    })
    const [open, setOpen] = useState(false)
    if (status.data?.enabled !== true) return null
    return (
        <Sheet open={open} onOpenChange={setOpen}>
            <ActionTooltip label={m.assistant_open()}>
                <Button
                    aria-label={m.assistant_open()}
                    data-slot="assistant-trigger"
                    onClick={() => setOpen(true)}
                    size="icon"
                    variant="ghost">
                    <StarsIcon aria-hidden="true" className="size-5" />
                </Button>
            </ActionTooltip>
            <SheetContent className="w-full gap-0 p-0 sm:max-w-md" overlay={false} side="right">
                {open ? <AssistantConversation projectId={projectId} /> : null}
            </SheetContent>
        </Sheet>
    )
}

function AssistantConversation({ projectId }: { readonly projectId: string | null }) {
    useLanguage()
    const [state, setState] = useState<PanelState>(emptyState)
    const [draft, setDraft] = useState('')
    const [sendFailed, setSendFailed] = useState(false)
    const [generation, setGeneration] = useState(0)
    const bottom = useRef<HTMLDivElement>(null)

    useEffect(() => {
        setState(emptyState)
        const source = new EventSource('/api/assistant/stream', { withCredentials: true })
        source.addEventListener('frame', event => {
            const frame = JSON.parse((event as MessageEvent<string>).data) as Frame
            setState(current => applyFrame(current, frame))
        })
        return () => source.close()
    }, [generation])

    useEffect(() => {
        bottom.current?.scrollIntoView({ block: 'end' })
    }, [state.entries.length, state.partial, state.approvals.length])

    async function send(event?: FormEvent) {
        event?.preventDefault()
        const text = draft.trim()
        if (text.length === 0) return
        setSendFailed(false)
        const response = await post('/api/assistant/messages', {
            text,
            ...(projectId === null ? {} : { projectId }),
        })
        if (response.ok) setDraft('')
        else setSendFailed(true)
    }

    function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            void send()
        }
    }

    async function clear() {
        await post('/api/assistant/history', undefined, 'DELETE')
        setGeneration(value => value + 1)
    }

    return (
        <div className="flex h-full min-h-0 flex-col">
            <SheetHeader className="flex-row items-start justify-between gap-3 border-b border-border/60 p-4 pr-12">
                <div className="min-w-0">
                    <SheetTitle>{m.assistant_title()}</SheetTitle>
                    <SheetDescription>{m.assistant_description()}</SheetDescription>
                </div>
                <ActionTooltip label={m.assistant_clear()}>
                    <Button
                        aria-label={m.assistant_clear()}
                        onClick={() => void clear()}
                        size="icon"
                        variant="ghost">
                        <TrashBinMinimalisticIcon aria-hidden="true" className="size-4" />
                    </Button>
                </ActionTooltip>
            </SheetHeader>

            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
                {state.entries.length === 0 && state.partial === '' ? (
                    <p className="text-sm text-muted-foreground">{m.assistant_empty()}</p>
                ) : null}
                <ol className="flex flex-col gap-3">
                    {state.entries.map(entry => (
                        <EntryRow entry={entry} key={entry.id} />
                    ))}
                    {state.partial === '' ? null : (
                        <li className="text-sm whitespace-pre-wrap">{state.partial}</li>
                    )}
                </ol>

                {state.approvals.map(approval => {
                    const ids = approval.arguments.publications
                    const count = Array.isArray(ids) ? ids.length : null
                    // The assistant's tools take times as written in the project time zone.
                    const time =
                        typeof approval.arguments.time === 'string' ? approval.arguments.time : null
                    const overLimit = approval.arguments.exceedCadence === true
                    return (
                        <section
                            aria-label={m.assistant_approval_title()}
                            className="mt-4 rounded-lg border border-border bg-surface-raised p-3"
                            key={approval.callId}>
                            <h3 className="text-sm font-medium">{m.assistant_approval_title()}</h3>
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
                <div ref={bottom} />
            </div>

            <form className="border-t border-border/60 p-3" onSubmit={event => void send(event)}>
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
                        ) : null}
                        <Button disabled={draft.trim().length === 0} size="sm" type="submit">
                            {m.assistant_send()}
                        </Button>
                    </div>
                </div>
            </form>
        </div>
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
                <li className="text-sm whitespace-pre-wrap">{entry.text}</li>
            )}
        </>
    )
}
