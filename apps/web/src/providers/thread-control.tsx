import { MAX_THREAD_MESSAGES, type TextCountUnit, type ThreadMediaItem } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { cn } from '@postdot/ui/lib/utils'
import { AddIcon } from '@solar-icons/react/linear/add'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { AltArrowUpIcon } from '@solar-icons/react/linear/alt-arrow-up'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import { MediaPreview, readyRepresentation } from '@/components/media-asset-card'
import { MediaAttachmentPicker } from '@/components/media-attachment-picker'
import { useMediaReferences } from '@/components/post-composer/use-media-references'
import type { MediaReference } from '@/lib/api'
import { mediaPreviewSizes } from '@/lib/media-image-sources'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

import type { ProviderFieldProps } from './contract'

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
    measure,
    maxMedia,
    context,
}: ProviderFieldProps & {
    readonly measure: ThreadMeasurement
    /** One message's attachment count, from the provider package that declares it. */
    readonly maxMedia?: number
}) {
    const messages: readonly ThreadMessage[] = Array.isArray(value)
        ? value.filter(
              (item): item is ThreadMessage =>
                  !!item && typeof item === 'object' && typeof item.text === 'string'
          )
        : []
    const [picking, setPicking] = useState<number | null>(null)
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

    function writeMedia(index: number, media: readonly ThreadMediaItem[]) {
        onChange(
            messages.map((message, position) =>
                position === index
                    ? // A message without media keeps the shape a thread had before media, so
                      // an emptied picker leaves no empty array in the content.
                      { text: message.text, ...(media.length > 0 ? { media } : {}) }
                    : message
            )
        )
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
                const { count, limit, invalid } = measure(message.text)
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
                                {m.thread_message({ number: formatMessageNumber(number) })}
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
                                        {m.thread_count({
                                            count:
                                                count === null ? '-' : formatMessageNumber(count),
                                            limit: formatMessageNumber(limit),
                                        })}
                                    </span>
                                    {invalid && message.text.trim() ? (
                                        <span id={`${id}-error`} className="text-destructive">
                                            {m.thread_message_invalid()}
                                        </span>
                                    ) : null}
                                </div>
                                <div className="flex shrink-0 items-center opacity-60 transition-opacity group-focus-within/message:opacity-100 group-hover/message:opacity-100 motion-reduce:transition-none">
                                    <IconButton
                                        shortcut="Alt ↑"
                                        type="button"
                                        variant="ghost"
                                        size="icon-xs"
                                        disabled={disabled || index === 0}
                                        label={m.thread_move_up({
                                            number: formatMessageNumber(number),
                                        })}
                                        onClick={() => move(index, -1)}>
                                        <AltArrowUpIcon aria-hidden="true" />
                                    </IconButton>

                                    <IconButton
                                        shortcut="Alt ↓"
                                        type="button"
                                        variant="ghost"
                                        size="icon-xs"
                                        disabled={disabled || index === messages.length - 1}
                                        label={m.thread_move_down({
                                            number: formatMessageNumber(number),
                                        })}
                                        onClick={() => move(index, 1)}>
                                        <AltArrowDownIcon aria-hidden="true" />
                                    </IconButton>

                                    <IconButton
                                        type="button"
                                        variant="ghost"
                                        size="icon-xs"
                                        disabled={disabled}
                                        label={m.thread_remove({
                                            number: formatMessageNumber(number),
                                        })}
                                        onClick={() => remove(index)}>
                                        <CloseIcon aria-hidden="true" />
                                    </IconButton>
                                </div>
                            </div>
                            {maxMedia === undefined || context === undefined ? null : (
                                <ThreadMessageMedia
                                    projectId={context.projectId}
                                    number={number}
                                    media={message.media ?? []}
                                    maxMedia={maxMedia}
                                    disabled={disabled}
                                    picking={picking === key}
                                    onPick={next => setPicking(next ? key : null)}
                                    onChange={media => writeMedia(index, media)}
                                />
                            )}
                        </div>
                    </div>
                )
            })}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="-ms-2 text-muted-foreground"
                    disabled={disabled || full}
                    onClick={add}>
                    <AddIcon aria-hidden="true" />
                    {m.thread_add()}
                </Button>
                {full ? (
                    <p className="text-xs text-muted-foreground">
                        {m.thread_limit({ limit: formatMessageNumber(MAX_THREAD_MESSAGES) })}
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

/** One message of the thread as the editor writes it: its text, and its own attachments. */
interface ThreadMessage {
    readonly text: string
    readonly media?: readonly ThreadMediaItem[]
}

/**
 * What one message attaches on its own. The count is the destination's own, so the control
 * stops where the channel would refuse the message, and a message without media shows only
 * the button that adds some.
 */
function ThreadMessageMedia({
    projectId,
    number,
    media,
    maxMedia,
    disabled,
    picking,
    onPick,
    onChange,
}: {
    readonly projectId: string
    readonly number: number
    readonly media: readonly ThreadMediaItem[]
    readonly maxMedia: number
    readonly disabled: boolean
    readonly picking: boolean
    readonly onPick: (picking: boolean) => void
    readonly onChange: (media: readonly ThreadMediaItem[]) => void
}) {
    // One read per message: the picker and the thumbnails share the loaded items.
    const references = useMediaReferences(
        projectId,
        media.map(item => item.assetId),
        !disabled
    )
    const atLimit = media.length >= maxMedia
    return (
        <div className="mt-1" data-thread-message-media={number}>
            {media.length > 0 ? (
                <ul className="flex flex-wrap items-center gap-2">
                    {media.map(item => (
                        <li key={item.assetId} className="relative">
                            <ThreadMediaThumb
                                reference={references.find(
                                    candidate => candidate.asset.id === item.assetId
                                )}
                                projectId={projectId}
                            />
                            <IconButton
                                type="button"
                                variant="secondary"
                                size="icon-xs"
                                className="absolute -end-1.5 -top-1.5"
                                disabled={disabled}
                                label={m.thread_media_remove({
                                    number: formatMessageNumber(number),
                                })}
                                onClick={() =>
                                    onChange(media.filter(entry => entry.assetId !== item.assetId))
                                }>
                                <CloseIcon aria-hidden="true" />
                            </IconButton>
                        </li>
                    ))}
                </ul>
            ) : null}
            {atLimit ? (
                <p className="mt-1 text-xs text-muted-foreground">
                    {m.thread_media_limit({ limit: formatMessageNumber(maxMedia) })}
                </p>
            ) : picking ? (
                <div className="mt-2 rounded-md bg-surface-inset/40 p-2">
                    <MediaAttachmentPicker
                        variant="publication-new-inline"
                        projectId={projectId}
                        value={media}
                        onChange={next =>
                            onChange(
                                next.map(selection => ({
                                    assetId: selection.assetId,
                                    ...(selection.accessibilityText === undefined
                                        ? {}
                                        : { accessibilityText: selection.accessibilityText }),
                                }))
                            )
                        }
                        disabled={disabled}
                        emptyDescription={m.thread_media_empty({
                            number: formatMessageNumber(number),
                        })}
                    />
                </div>
            ) : (
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="-ms-2 h-7 text-xs text-muted-foreground"
                    disabled={disabled}
                    onClick={() => onPick(true)}>
                    <GalleryIcon aria-hidden="true" />
                    {m.thread_media_add({ number: formatMessageNumber(number) })}
                </Button>
            )}
        </div>
    )
}

function ThreadMediaThumb({
    reference,
    projectId,
}: {
    readonly reference: MediaReference | undefined
    readonly projectId: string
}) {
    if (reference === undefined) {
        return (
            <span
                className="block size-12 animate-pulse rounded-md bg-surface-inset"
                aria-hidden="true"
            />
        )
    }
    return (
        <MediaPreview
            sizes={mediaPreviewSizes}
            alt={reference.asset.defaultAccessibilityText ?? ''}
            projectId={projectId}
            asset={reference}
            representation={readyRepresentation(reference)}
            className="size-12 rounded-md object-cover"
        />
    )
}

export type ThreadMeasurement = (text: string) => {
    count: number | null
    limit: number
    invalid: boolean
    /** The destination's own unit, so a split counts in the same one. */
    unit: TextCountUnit
}

export function threadControl(measure: ThreadMeasurement, maxMedia?: number) {
    return {
        default: (props: ProviderFieldProps) => (
            <ThreadControl {...props} measure={measure} maxMedia={maxMedia} />
        ),
    }
}
