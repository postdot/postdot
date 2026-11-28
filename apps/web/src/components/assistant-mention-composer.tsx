import { assistantReferenceToken, type AssistantReference } from '@postdot/core'
import { Textarea } from '@postdot/ui/components/textarea'
import { useQuery } from '@tanstack/react-query'
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'

import { assistantDraft } from '@/lib/assistant-draft'
import * as m from '@/paraglide/messages.js'

export function AssistantMentionComposer({
    value,
    onChange,
    onSend,
    insertRef,
}: {
    readonly value: string
    readonly onChange: (value: string) => void
    readonly onSend: () => void
    /** Receives a function that inserts text at the cursor, for dictation. */
    readonly insertRef?: RefObject<((text: string) => void) | null>
}) {
    const listId = useId()
    const field = useRef<HTMLTextAreaElement>(null)
    const [caret, setCaret] = useState(0)
    const selected = useRef<{ start: number; end: number } | null>(null)
    const [dismissed, setDismissed] = useState(false)
    const [active, setActive] = useState(0)
    const draft = assistantDraft(value)
    const trigger = draft.text.slice(0, caret).match(/(?:^|\s)@([^@\n[\]]{0,60})$/)
    const query = trigger?.[1] ?? ''
    const start = caret - query.length - 1
    const opened = trigger !== null && !dismissed && !draft.hasReference(start, caret)
    const matches = useQuery({
        queryKey: ['assistant-references', query],
        enabled: opened,
        queryFn: async ({ signal }) => {
            const params = new URLSearchParams({ q: query.padEnd(2), references: 'true' })
            const response = await fetch(`/api/search?${params}`, { signal })
            if (!response.ok) throw new Error('Search could not complete')
            return (await response.json()) as {
                results: (AssistantReference & { description: string; projectName: string })[]
            }
        },
    })
    const results = matches.data?.results ?? []
    const selection = Math.min(active, results.length - 1)
    const kinds = {
        project: m.assistant_reference_project,
        post: m.assistant_reference_post,
        publication: m.assistant_reference_publication,
        channel: m.assistant_reference_channel,
        media: m.assistant_reference_media,
    }

    function insert(reference: AssistantReference) {
        const token = assistantReferenceToken(reference) + ' '
        const nextCaret = start + assistantDraft(token).text.length
        onChange(draft.replace(start, caret, token))
        setDismissed(true)
        requestAnimationFrame(() => {
            field.current?.focus()
            field.current?.setSelectionRange(nextCaret, nextCaret)
        })
    }

    function insertAtCursor(text: string) {
        // Before the person ever placed the cursor, dictated text goes at the end.
        const start = Math.min(selected.current?.start ?? draft.text.length, draft.text.length)
        const end = Math.min(selected.current?.end ?? start, draft.text.length)
        const before = draft.text.slice(0, start)
        const after = draft.text.slice(end)
        const lead = before !== '' && !/\s$/.test(before) ? ' ' : ''
        const trail = after !== '' && !/^\s/.test(after) ? ' ' : ''
        onChange(draft.replace(start, end, lead + text + trail))
        const next = start + lead.length + text.length
        selected.current = { start: next, end: next }
        requestAnimationFrame(() => {
            field.current?.focus()
            field.current?.setSelectionRange(next, next)
        })
    }
    useLayoutEffect(() => {
        if (insertRef) insertRef.current = insertAtCursor
    })

    function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
        if (event.nativeEvent.isComposing) return
        if (opened && event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            setDismissed(true)
            return
        }
        if (opened && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && results.length) {
            event.preventDefault()
            const next =
                (selection + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length
            setActive(next)
            document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' })
            return
        }
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            const reference = results[selection]
            if (opened) {
                if (reference) insert(reference)
            } else onSend()
        }
    }

    return (
        <div className="relative">
            <Textarea
                ref={field}
                role={opened ? 'combobox' : undefined}
                aria-autocomplete="list"
                aria-expanded={opened || undefined}
                aria-controls={opened ? listId : undefined}
                aria-activedescendant={
                    opened && selection >= 0 ? `${listId}-${selection}` : undefined
                }
                aria-label={m.assistant_placeholder()}
                className="max-h-40 min-h-16 resize-none"
                placeholder={m.assistant_placeholder()}
                value={draft.text}
                onBlur={() => setDismissed(true)}
                onSelect={event => {
                    const { selectionStart, selectionEnd } = event.currentTarget
                    selected.current = { start: selectionStart, end: selectionEnd }
                    setCaret(selectionStart)
                }}
                onChange={event => {
                    onChange(draft.edit(event.target.value))
                    selected.current = {
                        start: event.target.selectionStart,
                        end: event.target.selectionEnd,
                    }
                    setCaret(event.target.selectionStart)
                    setDismissed(false)
                    setActive(0)
                }}
                onKeyDown={keyDown}
            />
            {opened ? (
                <div className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-60 overflow-y-auto overscroll-contain rounded-lg border bg-surface-raised p-1 shadow-surface">
                    <ul id={listId} role="listbox" aria-label={m.assistant_references()}>
                        {results.map((result, index) => (
                            <li
                                id={`${listId}-${index}`}
                                key={`${result.kind}:${result.projectId}:${result.id}`}
                                role="option"
                                aria-selected={index === selection}
                                className="flex cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm aria-selected:bg-surface-hover"
                                onMouseDown={event => event.preventDefault()}
                                onClick={() => insert(result)}>
                                <span className="min-w-0">
                                    <span className="block truncate">
                                        {result.title || result.projectName}
                                    </span>
                                    {result.kind === 'publication' ? (
                                        <span className="block truncate text-xs text-muted-foreground">
                                            {result.description}
                                        </span>
                                    ) : null}
                                </span>
                                <span className="shrink-0 text-xs text-muted-foreground">
                                    {kinds[result.kind]()}
                                </span>
                            </li>
                        ))}
                    </ul>
                    {results.length === 0 ? (
                        <p role="status" className="px-2 py-1.5 text-sm text-muted-foreground">
                            {matches.isError
                                ? m.assistant_history_error()
                                : matches.isPending
                                  ? m.common_loading()
                                  : m.assistant_references_empty()}
                        </p>
                    ) : null}
                </div>
            ) : null}
        </div>
    )
}
