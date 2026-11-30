import type { ReactNode } from 'react'

import { studioAnswerLink } from '@/lib/assistant-layout'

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
    if (href && /^(?:https?:)?\/\//i.test(href)) {
        try {
            url = new URL(href, origin)
        } catch {
            return <span>{children}</span>
        }
    }
    if (
        !url ||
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
