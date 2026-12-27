import type { AssistantReferenceKind } from '@postdot/core'
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from '@postdot/ui/components/tooltip'
import { CalendarMinimalisticIcon } from '@solar-icons/react/linear/calendar-minimalistic'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { DocumentTextIcon } from '@solar-icons/react/linear/document-text'
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { Widget2Icon } from '@solar-icons/react/linear/widget-2'
import type { JSONContent } from '@tiptap/core'
import { useState, type ReactNode } from 'react'

import { renderUserNode } from '@/components/assistant-user-message-render'
import { api } from '@/lib/api'
import {
    ASSISTANT_MEDIA_NODE,
    isAssistantReferenceKind,
    parseAssistantComposerDoc,
} from '@/lib/assistant-composer-doc'
import * as m from '@/paraglide/messages.js'

export function assistantReferenceKindLabel(kind: AssistantReferenceKind): string {
    switch (kind) {
        case 'project':
            return m.assistant_reference_project()
        case 'post':
            return m.assistant_reference_post()
        case 'publication':
            return m.assistant_reference_publication()
        case 'channel':
            return m.assistant_reference_channel()
        case 'media':
            return m.assistant_reference_media()
    }
}

export function AssistantReferenceIcon({
    kind,
    className = 'size-3.5 shrink-0',
}: {
    readonly kind: AssistantReferenceKind
    readonly className?: string
}) {
    switch (kind) {
        case 'project':
            return <Widget2Icon aria-hidden="true" className={className} />
        case 'post':
            return <DocumentTextIcon aria-hidden="true" className={className} />
        case 'publication':
            return <CalendarMinimalisticIcon aria-hidden="true" className={className} />
        case 'channel':
            return <LinkIcon aria-hidden="true" className={className} />
        case 'media':
            return <GalleryIcon aria-hidden="true" className={className} />
    }
}

/**
 * Atomic inline mention chip shared between the rich composer and conversation history.
 * Uses a non-interactive TooltipTrigger span so it remains valid inside `role="textbox"`.
 */
export function AssistantMentionChip({
    kind,
    title,
    selected = false,
    focusable = false,
}: {
    readonly kind: AssistantReferenceKind
    readonly title: string
    readonly selected?: boolean
    /** History chips take focus so their tooltip is reachable from the keyboard. */
    readonly focusable?: boolean
}) {
    const kindLabel = assistantReferenceKindLabel(kind)
    return (
        <Tooltip>
            <TooltipTrigger
                render={
                    <span
                        data-assistant-mention-chip="true"
                        data-reference-kind={kind}
                        data-selected={selected ? 'true' : undefined}
                        tabIndex={focusable ? 0 : undefined}
                        className={
                            'mx-0.5 inline-flex max-w-52 items-center gap-1 rounded-[6px] border px-1.5 py-0.5 align-baseline text-[13px] leading-tight font-medium text-foreground outline-none select-none focus-visible:ring-2 focus-visible:ring-ring ' +
                            (selected
                                ? 'border-primary bg-primary/15 ring-2 ring-ring'
                                : 'border-primary/25 bg-primary/10')
                        }>
                        <AssistantReferenceIcon
                            kind={kind}
                            className="size-3.5 shrink-0 text-primary"
                        />
                        <span className="truncate">{title}</span>
                        <span className="sr-only">{` (${kindLabel})`}</span>
                    </span>
                }
            />
            <TooltipContent>{`${kindLabel}: ${title}`}</TooltipContent>
        </Tooltip>
    )
}

/**
 * Inline image/media chip used inside the composer and conversation history.
 * Displays an authenticated thumbnail with a graceful fallback icon for non-image media.
 */
export function AssistantMediaChip({
    projectId,
    id,
    title,
    uploading = false,
    previewUrl = null,
    selected = false,
    variant = 'composer',
    onRemove,
}: {
    readonly projectId: string
    readonly id: string
    readonly title: string
    readonly uploading?: boolean
    readonly previewUrl?: string | null
    readonly selected?: boolean
    readonly variant?: 'composer' | 'history'
    readonly onRemove?: () => void
}) {
    const [imageFailed, setImageFailed] = useState(false)
    const src = previewUrl ?? api.mediaContentUrl(projectId, id, 'thumbnail')
    const kindLabel = m.assistant_reference_media()
    const thumbSize = variant === 'history' ? 'size-7' : 'size-5'

    return (
        <Tooltip>
            <TooltipTrigger
                render={
                    <span
                        data-assistant-media-chip="true"
                        data-media-id={id}
                        data-selected={selected ? 'true' : undefined}
                        data-uploading={uploading ? 'true' : undefined}
                        tabIndex={variant === 'history' ? 0 : undefined}
                        className={
                            'mx-0.5 inline-flex max-w-60 items-center gap-1.5 rounded-[6px] border bg-surface-inset/70 py-0.5 pe-1.5 ps-0.5 align-middle text-xs font-medium text-foreground outline-none select-none focus-visible:ring-2 focus-visible:ring-ring ' +
                            (selected ? 'border-primary ring-2 ring-ring' : 'border-border/80') +
                            (uploading ? ' opacity-70' : '')
                        }>
                        {imageFailed ? (
                            <span
                                aria-hidden="true"
                                className={`flex ${thumbSize} shrink-0 items-center justify-center rounded-[4px] bg-surface-inset text-muted-foreground`}>
                                <GalleryIcon className="size-3.5" />
                            </span>
                        ) : (
                            <img
                                src={src}
                                alt=""
                                loading="lazy"
                                onError={() => setImageFailed(true)}
                                className={`${thumbSize} shrink-0 rounded-[4px] bg-surface-inset object-cover`}
                            />
                        )}
                        <span className="truncate">
                            {uploading ? m.media_uploading({ filename: title }) : title}
                        </span>
                        <span className="sr-only">{` (${kindLabel})`}</span>
                        {onRemove && !uploading ? (
                            <span
                                aria-hidden="true"
                                data-assistant-chip-remove="true"
                                onMouseDown={event => {
                                    event.preventDefault()
                                    event.stopPropagation()
                                }}
                                onClick={event => {
                                    event.preventDefault()
                                    event.stopPropagation()
                                    onRemove()
                                }}
                                className="ms-0.5 inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[2px] text-muted-foreground hover:bg-surface-hover hover:text-foreground">
                                <CloseIcon className="size-3" />
                            </span>
                        ) : null}
                    </span>
                }
            />
            <TooltipContent>{`${kindLabel}: ${title}`}</TooltipContent>
        </Tooltip>
    )
}

function renderUserReference(node: JSONContent, key: string): ReactNode {
    const attrs = node.attrs ?? {}
    if (node.type === ASSISTANT_MEDIA_NODE) {
        return (
            <AssistantMediaChip
                key={key}
                projectId={String(attrs.projectId ?? '')}
                id={String(attrs.id ?? '')}
                title={String(attrs.title ?? '')}
                variant="history"
            />
        )
    }
    return (
        <AssistantMentionChip
            key={key}
            kind={isAssistantReferenceKind(attrs.kind) ? attrs.kind : 'post'}
            title={String(attrs.title ?? '')}
            focusable
        />
    )
}

/**
 * Renders a sent user message in conversation history with the same light Markdown the composer
 * showed, and mention and inline media chips in place. Raw HTML never renders: text stays text.
 */
export function AssistantUserMessage({ text }: { readonly text: string }) {
    if (text.trim() === '') return null
    const doc = parseAssistantComposerDoc(text)
    return (
        <TooltipProvider delay={450}>
            <div
                data-assistant-user-message="true"
                // Written in the language of the person, which Studio's own may not be.
                dir="auto"
                className="space-y-1.5 rounded-lg bg-muted px-3 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap group-data-[assistant-docked=true]/panel:bg-surface-raised">
                {(doc.content ?? []).map((node, index) =>
                    renderUserNode(node, `n-${index}`, renderUserReference)
                )}
            </div>
        </TooltipProvider>
    )
}
