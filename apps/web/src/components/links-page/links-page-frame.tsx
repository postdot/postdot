import { cn } from '@postdot/ui/lib/utils'
import { useLayoutEffect, useRef, useState } from 'react'

import * as m from '@/paraglide/messages.js'

/**
 * The page itself, on the width of a phone: the document the server writes, in a frame that can
 * run nothing and open nothing. A new version replaces the old one in place, so the page keeps
 * its scroll while somebody types.
 */
export function LinksPageFrame({
    className,
    html,
}: {
    readonly className?: string
    readonly html: string | null
}) {
    const frame = useRef<HTMLIFrameElement>(null)
    const [ready, setReady] = useState(false)
    useLayoutEffect(() => {
        const page = frame.current?.contentDocument
        if (!ready || html === null || !page) return
        const next = new DOMParser().parseFromString(html, 'text/html')
        // Sandboxed away from new windows, a pressed link then does nothing.
        const nowhere = next.createElement('base')
        nowhere.target = '_blank'
        next.head.prepend(nowhere)
        const at = page.scrollingElement?.scrollTop ?? 0
        page.replaceChild(page.adoptNode(next.documentElement), page.documentElement)
        page.scrollingElement?.scrollTo(0, at)
    }, [html, ready])
    return (
        <iframe
            ref={frame}
            className={cn(
                'w-full max-w-97.5 rounded-xl bg-surface-raised shadow-overlay',
                className
            )}
            data-links-page-frame="true"
            sandbox="allow-same-origin"
            srcDoc="<!doctype html><title></title>"
            aria-label={m.builder_preview()}
            onLoad={() => setReady(true)}
        />
    )
}
