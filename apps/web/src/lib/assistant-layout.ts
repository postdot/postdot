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
        if (
            url.origin === origin &&
            !url.username &&
            !url.password &&
            (url.pathname === '/dashboard' || url.pathname.startsWith('/dashboard/'))
        ) {
            return url.pathname + url.search + url.hash
        }
    } catch {
        return null
    }
    return null
}
