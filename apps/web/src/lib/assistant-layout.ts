export type PanePreferences = {
    readonly fraction: number
    readonly side: 'left' | 'right'
    /** Width of the conversation beside a Studio page, once the person has resized it. */
    readonly paneWidth?: number
}

export const defaultPanePreferences: PanePreferences = { fraction: 0.5, side: 'right' }

export function paneLimits(width: number) {
    const minimum = Math.min(280, Math.floor(width / 2))
    return { minimum, maximum: width - minimum }
}

export function clampPaneWidth(width: number, available: number) {
    const { minimum, maximum } = paneLimits(available)
    return Math.min(maximum, Math.max(minimum, width))
}

/**
 * The conversation beside a Studio page starts at 26 rem: wide enough for answers and approval
 * cards, narrow enough that the page keeps a usable column. People can resize it within limits
 * that always leave the page at least 30 rem.
 */
export const defaultConversationPaneWidth = 416

export function conversationPaneLimits(frame: number) {
    const minimum = Math.min(320, Math.floor(frame / 2))
    return { minimum, maximum: Math.max(minimum, Math.min(640, frame - 480)) }
}

export function clampConversationPane(width: number, frame: number) {
    const { minimum, maximum } = conversationPaneLimits(frame)
    return Math.min(maximum, Math.max(minimum, width))
}

export function readPanePreferences(
    userId: string,
    storage: () => Pick<Storage, 'getItem' | 'setItem'> = () => window.localStorage
): PanePreferences {
    try {
        const stored = JSON.parse(storage().getItem(paneKey(userId)) ?? 'null')
        if (
            stored &&
            Number.isFinite(stored.fraction) &&
            stored.fraction > 0 &&
            stored.fraction < 1 &&
            (stored.side === 'left' || stored.side === 'right')
        ) {
            const paneWidth =
                Number.isFinite(stored.paneWidth) && stored.paneWidth > 0
                    ? { paneWidth: stored.paneWidth as number }
                    : {}
            return { fraction: stored.fraction, side: stored.side, ...paneWidth }
        }
    } catch {
        // Storage may be unavailable or contain a value from an older version.
    }
    return defaultPanePreferences
}

export function savePanePreferences(
    userId: string,
    preferences: PanePreferences,
    storage: () => Pick<Storage, 'getItem' | 'setItem'> = () => window.localStorage
) {
    try {
        storage().setItem(paneKey(userId), JSON.stringify(preferences))
    } catch {
        // The current layout still works when storage is unavailable.
    }
}

function paneKey(userId: string) {
    return `postdot:assistant-pane:${userId}`
}

/** An explicit `http:` or `https:` URL; protocol-relative `//host` forms are not accepted. */
export const explicitHttpUrl = /^https?:\/\//i
/** A path on this origin: one leading slash, never `//host` or `/\\host`. */
const rootRelativePath = /^\/(?![/\\])/

export function studioAnswerLink(href: string | undefined, origin: string) {
    if (!href || (!rootRelativePath.test(href) && !explicitHttpUrl.test(href))) return null
    try {
        const url = new URL(href, origin)
        const studioPath = url.pathname === '/dashboard' || url.pathname.startsWith('/dashboard/')
        if (url.origin === origin && !url.username && !url.password && studioPath) {
            return url.pathname + url.search + url.hash
        }
    } catch {
        return null
    }
    return null
}

/**
 * Some models write a Studio path from a tool result as plain text instead of a Markdown link.
 * Turn each bare project path into an empty link so the answer shows its Open beside action.
 */
export function linkStudioPaths(text: string) {
    return text.replace(
        /(^|[\s:])(\/dashboard\/projects\/[^\s)\]`]+?)([.,;!?]*)(?=\s|$)/g,
        (_, before: string, path: string, after: string) => `${before}[](${path})${after}`
    )
}
