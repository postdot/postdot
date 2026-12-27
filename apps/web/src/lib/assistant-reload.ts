const key = (userId: string) => `postdot:assistant-fills:${userId}`

/** Kept for this tab only: another tab opens on Studio. */
export function rememberAssistantFills(userId: string, fills: boolean): void {
    try {
        if (fills) window.sessionStorage.setItem(key(userId), '1')
        else window.sessionStorage.removeItem(key(userId))
    } catch {
        // Without storage, a reload comes back to Studio.
    }
}

/**
 * Whether this page is a reload of one the Assistant filled. An address opened in the same tab
 * is not: whoever follows a link wants the page it leads to.
 */
export function assistantFilledBeforeReload(userId: string): boolean {
    try {
        const [navigation] = window.performance.getEntriesByType('navigation')
        return (
            (navigation as PerformanceNavigationTiming | undefined)?.type === 'reload' &&
            window.sessionStorage.getItem(key(userId)) === '1'
        )
    } catch {
        return false
    }
}
