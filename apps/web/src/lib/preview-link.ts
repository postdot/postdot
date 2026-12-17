/** The first link a channel's text carries, as its own feed would show it. */
export interface PreviewLink {
    readonly href: string
    readonly host: string
    readonly path: string
}

const linkPattern = /https?:\/\/[^\s<>"'“”]+/u

/**
 * The first link in a post, which is the one a platform unfurls. Postdot reads no site
 * metadata, so the card names the address itself instead of inventing a title or an image.
 */
export function firstPreviewLink(text: string): PreviewLink | null {
    const match = linkPattern.exec(text)
    if (match === null) return null

    const raw = match[0].replace(/[.,;:!?)\]]+$/u, '')
    try {
        const url = new URL(raw)
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
        return {
            href: url.href,
            host: url.hostname,
            path: `${url.pathname}${url.search}`,
        }
    } catch {
        return null
    }
}
