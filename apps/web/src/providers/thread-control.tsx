import { MAX_THREAD_MESSAGES } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { cn } from '@postdot/ui/lib/utils'
import { parseXPostText } from '@postdot/x/text'
import { AddIcon } from '@solar-icons/react/linear/add'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { AltArrowUpIcon } from '@solar-icons/react/linear/alt-arrow-up'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { useEffect, useRef, type KeyboardEvent } from 'react'

import { ActionTooltip } from '@/components/action-tooltip'
import * as m from '@/paraglide/messages.js'

import type { ProviderFieldProps } from './contract'

type ThreadProvider = 'x' | 'bluesky' | 'mastodon'

function measure(provider: ThreadProvider, text: string) {
    const count =
        provider === 'x'
            ? parseXPostText(text).weightedLength
            : provider === 'bluesky'
              ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].length
              : text.length
    const limit = provider === 'x' ? 280 : provider === 'bluesky' ? 300 : 500
    const invalid =
        !text.trim() ||
        count === null ||
        count > limit ||
        (provider === 'x' && !parseXPostText(text).valid) ||
        (provider === 'bluesky' && text.length > 3000)
    return { count, limit, invalid }
}

/**
 * The replies of a thread, written under the first message as its continuation: a numbered
 * rail links them, each keeps its own count, and compact controls reorder or remove them
 * (Alt+Up and Alt+Down from the text too).
 */
function ThreadControl({
    value,
    disabled,
    fieldId,
    onChange,
    error,
    provider,
}: ProviderFieldProps & { readonly provider: ThreadProvider }) {
    const messages: readonly { text: string }[] = Array.isArray(value) ? value : []
    const nextKey = useRef(0)
    const keys = useRef<number[]>([])
    while (keys.current.length < messages.length) keys.current.push(nextKey.current++)
    keys.current.length = messages.length
    const editorElements = useRef(new Map<number, HTMLTextAreaElement>())
    const focusKey = useRef<number | null>(null)
    useEffect(() => {
        if (focusKey.current === null) return
        editorElements.current.get(focusKey.current)?.focus()
        focusKey.current = null
    })
    const full = messages.length >= MAX_THREAD_MESSAGES - 1

    function move(index: number, delta: number) {
        const target = index + delta
        if (target < 0 || target >= messages.length) return
        const updated = [...messages]
        const movedKeys = [...keys.current]
        ;[updated[index], updated[target]] = [updated[target]!, updated[index]!]
        ;[movedKeys[index], movedKeys[target]] = [movedKeys[target]!, movedKeys[index]!]
        keys.current = movedKeys
        focusKey.current = movedKeys[target]!
        onChange(updated)
    }

    function remove(index: number) {
        keys.current.splice(index, 1)
        const updated = messages.filter((_, position) => position !== index)
        // Keep the writer in the thread: focus the message that took this place, or the one above.
        focusKey.current = keys.current[Math.min(index, keys.current.length - 1)] ?? null
        onChange(updated.length ? updated : undefined)
    }

    function add() {
        focusKey.current = nextKey.current
        onChange([...messages, { text: '' }])
    }

    function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>, index: number) {
        if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
        event.preventDefault()
        move(index, event.key === 'ArrowUp' ? -1 : 1)
    }

    return (
        <fieldset
            disabled={disabled}
            aria-describedby={error ? `${fieldId}-error` : undefined}
            className="min-w-0"
            data-thread-editor>
            <legend className="sr-only">{m.thread_title()}</legend>
            {messages.map((message, index) => {
                const number = index + 2
                const key = keys.current[index]!
                const { count, limit, invalid } = measure(provider, message.text)
                const id = `${fieldId}-${key}`
                return (
                    <div
                        key={key}
                        data-thread-message={number}
                        className="group/message grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3">
                        <div className="flex flex-col items-center pt-0.5" aria-hidden="true">
                            <span className="grid size-6 place-items-center rounded-full border border-border text-[0.6875rem] tabular-nums text-muted-foreground">
                                {number}
                            </span>
                            <span className="mt-1 w-px flex-1 bg-border" />
                        </div>
                        <div className="min-w-0 pb-3">
                            <label className="sr-only" htmlFor={id}>
                                {m.thread_message({ number })}
                            </label>
                            <textarea
                                id={id}
                                ref={node => {
                                    if (node) editorElements.current.set(key, node)
                                    else editorElements.current.delete(key)
                                }}
                                value={message.text}
                                disabled={disabled}
                                rows={1}
                                placeholder={m.thread_placeholder()}
                                aria-invalid={invalid}
                                aria-describedby={`${id}-count${invalid && message.text.trim() ? ` ${id}-error` : ''}`}
                                onKeyDown={event => onKeyDown(event, index)}
                                onChange={event =>
                                    onChange(
                                        messages.map((item, position) =>
                                            position === index ? { text: event.target.value } : item
                                        )
                                    )
                                }
                                className="field-sizing-content block min-h-6 w-full resize-none bg-transparent py-0.5 text-base leading-6 outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed md:text-sm"
                            />
                            <div className="mt-1 flex min-h-7 items-center justify-between gap-2 text-xs">
                                <div className="flex min-w-0 items-center gap-3">
                                    <span
                                        id={`${id}-count`}
                                        className={cn(
                                            'tabular-nums',
                                            invalid && message.text.trim()
                                                ? 'text-destructive'
                                                : 'text-muted-foreground'
                                        )}>
                                        {m.thread_count({ count: count ?? '-', limit })}
                                    </span>
                                    {invalid && message.text.trim() ? (
                                        <span id={`${id}-error`} className="text-destructive">
                                            {m.thread_message_invalid()}
                                        </span>
                                    ) : null}
                                </div>
                                <div className="flex shrink-0 items-center opacity-60 transition-opacity group-focus-within/message:opacity-100 group-hover/message:opacity-100 motion-reduce:transition-none">
                                    <ActionTooltip
                                        label={m.thread_move_up({ number })}
                                        shortcut="Alt ↑">
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon-xs"
                                            disabled={disabled || index === 0}
                                            aria-label={m.thread_move_up({ number })}
                                            onClick={() => move(index, -1)}>
                                            <AltArrowUpIcon aria-hidden="true" />
                                        </Button>
                                    </ActionTooltip>
                                    <ActionTooltip
                                        label={m.thread_move_down({ number })}
                                        shortcut="Alt ↓">
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon-xs"
                                            disabled={disabled || index === messages.length - 1}
                                            aria-label={m.thread_move_down({ number })}
                                            onClick={() => move(index, 1)}>
                                            <AltArrowDownIcon aria-hidden="true" />
                                        </Button>
                                    </ActionTooltip>
                                    <ActionTooltip label={m.thread_remove({ number })}>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon-xs"
                                            disabled={disabled}
                                            aria-label={m.thread_remove({ number })}
                                            onClick={() => remove(index)}>
                                            <CloseIcon aria-hidden="true" />
                                        </Button>
                                    </ActionTooltip>
                                </div>
                            </div>
                        </div>
                    </div>
                )
            })}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="-ml-2 text-muted-foreground"
                    disabled={disabled || full}
                    onClick={add}>
                    <AddIcon aria-hidden="true" />
                    {m.thread_add()}
                </Button>
                {full ? (
                    <p className="text-xs text-muted-foreground">
                        {m.thread_limit({ limit: MAX_THREAD_MESSAGES })}
                    </p>
                ) : null}
            </div>
            {error ? (
                <p id={`${fieldId}-error`} role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            ) : null}
        </fieldset>
    )
}

export const threadControls = {
    x: (props: ProviderFieldProps) => <ThreadControl {...props} provider="x" />,
    bluesky: (props: ProviderFieldProps) => <ThreadControl {...props} provider="bluesky" />,
    mastodon: (props: ProviderFieldProps) => <ThreadControl {...props} provider="mastodon" />,
}
