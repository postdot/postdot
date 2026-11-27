export type PanePreferences = { readonly fraction: number; readonly side: 'left' | 'right' }

export const defaultPanePreferences: PanePreferences = { fraction: 0.5, side: 'right' }

export function paneLimits(width: number) {
    const minimum = Math.min(280, Math.floor(width / 2))
    return { minimum, maximum: width - minimum }
}

export function clampPaneWidth(width: number, available: number) {
    const { minimum, maximum } = paneLimits(available)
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
            return { fraction: stored.fraction, side: stored.side }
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

export function studioAnswerLink(href: string | undefined, origin: string) {
    if (!href || (!href.startsWith('/') && !/^https?:\/\//i.test(href))) return null
    try {
        const url = new URL(href, origin)
        const studioPath = url.pathname === '/dashboard' || url.pathname.startsWith('/dashboard/')
        if (url.origin === origin && !url.username && !url.password && studioPath) {
            return url.pathname + url.search + url.hash
        }
        // Tool results only give relative Studio paths, so a Studio path on another host is a
        // domain the model made up: keep the person in this Studio instead of sending them away.
        if (url.origin !== origin && url.pathname.startsWith('/dashboard/projects/')) {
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
