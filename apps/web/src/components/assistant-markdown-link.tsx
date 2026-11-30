import type { ReactNode } from 'react'

import { explicitHttpUrl, studioAnswerLink } from '@/lib/assistant-layout'

/** Answers never embed raw HTML or images: either could load remote content unasked. */
export const assistantMarkdownOptions = { skipHtml: true, disallowedElements: ['img'] }

export function AssistantMarkdownLink({
    href,
    origin,
    onOpenStudio,
    openLabel,
    children,
}: {
    readonly href: string | undefined
    readonly origin: string
    readonly onOpenStudio: (path: string) => void
    readonly openLabel: string
    readonly children: ReactNode
}) {
    const studioHref = studioAnswerLink(href, origin)
    if (studioHref) {
        return (
            <span>
                {children}{' '}
                <button
                    type="button"
                    className="cursor-pointer text-primary underline underline-offset-2"
                    onClick={() => onOpenStudio(studioHref)}>
                    {openLabel}
                </button>
            </span>
        )
    }
    let url: URL | undefined
    if (href && explicitHttpUrl.test(href)) {
        try {
            url = new URL(href)
        } catch {
            return <span>{children}</span>
        }
    }
    // Same-origin pages outside the dashboard are never links: only Studio paths open beside.
    if (
        !url ||
        url.origin === new URL(origin).origin ||
        (url.protocol !== 'https:' && url.protocol !== 'http:') ||
        url.username ||
        url.password
    ) {
        return <span>{children}</span>
    }
    return (
        <a
            href={url.href}
            className="text-primary underline"
            rel="noopener noreferrer"
            target="_blank">
            {children} (<bdi dir="ltr">{url.host}</bdi>)
        </a>
    )
}
