import type { JSONContent } from '@tiptap/core'
import { Fragment, type ReactNode } from 'react'

import {
    ASSISTANT_MEDIA_NODE,
    ASSISTANT_MENTION_NODE,
    isComposerLinkHref,
} from '@/lib/assistant-composer-doc'

/** Renders one node of a parsed user message, mirroring what the composer showed when it was sent. */
export function renderUserNode(
    node: JSONContent,
    key: string,
    renderReference: (node: JSONContent, key: string) => ReactNode
): ReactNode {
    const children = (node.content ?? []).map((child, index) =>
        renderUserNode(child, `${key}-${index}`, renderReference)
    )
    switch (node.type) {
        case 'paragraph':
            return (
                <p key={key} className="min-h-[1lh]">
                    {children}
                </p>
            )
        case 'heading': {
            const level = typeof node.attrs?.level === 'number' ? node.attrs.level : 2
            const size = level === 1 ? 'text-base' : 'text-sm'
            return (
                <p key={key} role="heading" aria-level={level} className={`${size} font-semibold`}>
                    {children}
                </p>
            )
        }
        case 'bulletList':
            return (
                <ul key={key} className="list-disc pl-5">
                    {children}
                </ul>
            )
        case 'orderedList':
            return (
                <ol
                    key={key}
                    start={typeof node.attrs?.start === 'number' ? node.attrs.start : undefined}
                    className="list-decimal pl-5">
                    {children}
                </ol>
            )
        case 'listItem':
            return <li key={key}>{children}</li>
        case 'blockquote':
            return (
                <blockquote key={key} className="border-l-2 border-muted-foreground/40 pl-3">
                    {children}
                </blockquote>
            )
        case 'codeBlock':
            return (
                <pre
                    key={key}
                    className="overflow-x-auto rounded-md bg-surface-inset p-2 font-mono text-xs whitespace-pre">
                    {(node.content ?? []).map(child => child.text ?? '').join('')}
                </pre>
            )
        case 'hardBreak':
            return <br key={key} />
        case ASSISTANT_MEDIA_NODE:
        case ASSISTANT_MENTION_NODE:
            return renderReference(node, key)
        case 'text': {
            let content: ReactNode = node.text ?? ''
            let href: string | undefined
            for (const mark of node.marks ?? []) {
                if (mark.type === 'link' && typeof mark.attrs?.href === 'string') {
                    href = mark.attrs.href
                    continue
                }
                if (mark.type === 'bold') content = <strong>{content}</strong>
                else if (mark.type === 'italic') content = <em>{content}</em>
                else if (mark.type === 'strike') content = <s>{content}</s>
                else if (mark.type === 'code')
                    content = (
                        <code className="rounded bg-surface-inset px-1 font-mono text-xs">
                            {content}
                        </code>
                    )
            }
            // ADR-105: only explicit http(s) addresses link, and the destination host stays visible.
            if (href && isComposerLinkHref(href)) {
                const url = new URL(href)
                return (
                    <a
                        key={key}
                        href={url.href}
                        rel="noopener noreferrer"
                        target="_blank"
                        className="text-primary underline">
                        {content} (<bdi dir="ltr">{url.host}</bdi>)
                    </a>
                )
            }
            return <Fragment key={key}>{content}</Fragment>
        }
        default:
            return <Fragment key={key}>{children}</Fragment>
    }
}
