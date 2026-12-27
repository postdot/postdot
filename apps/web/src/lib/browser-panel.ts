export interface BrowserPanelPreferences {
    readonly width: number
    readonly side: 'left' | 'right'
    readonly maximized: boolean
    readonly autoOpen: boolean
}

export const defaultBrowserPanelPreferences: BrowserPanelPreferences = {
    width: 880,
    side: 'right',
    maximized: false,
    autoOpen: true,
}

/** The split pane never goes below 480 px and never takes more than 70 percent. */
export function clampBrowserWidth(width: number, available: number): number {
    if (!Number.isFinite(width) || available <= 0) return defaultBrowserPanelPreferences.width
    const minimum = Math.min(480, Math.floor(available / 2))
    const maximum = Math.max(minimum, Math.floor(available * 0.7))
    return Math.min(maximum, Math.max(minimum, Math.round(width)))
}

export function browserPanelLimits(available: number) {
    const minimum = Math.min(480, Math.floor(available / 2))
    return { minimum, maximum: Math.max(minimum, Math.floor(available * 0.7)) }
}

function panelKey(userId: string) {
    return `postdot:browser-panel:${userId}`
}

export function readBrowserPanelPreferences(
    userId: string,
    storage: () => Pick<Storage, 'getItem' | 'setItem'> = () => window.localStorage
): BrowserPanelPreferences {
    try {
        const stored = JSON.parse(
            storage().getItem(panelKey(userId)) ?? 'null'
        ) as Partial<BrowserPanelPreferences> | null
        if (stored && typeof stored === 'object') {
            return {
                width:
                    Number.isFinite(stored.width) && (stored.width as number) > 0
                        ? (stored.width as number)
                        : defaultBrowserPanelPreferences.width,
                side: stored.side === 'left' ? 'left' : 'right',
                maximized: stored.maximized === true,
                autoOpen: stored.autoOpen !== false,
            }
        }
    } catch {
        // Storage may be unavailable or hold an older shape.
    }
    return defaultBrowserPanelPreferences
}

export function saveBrowserPanelPreferences(
    userId: string,
    preferences: BrowserPanelPreferences,
    storage: () => Pick<Storage, 'getItem' | 'setItem'> = () => window.localStorage
) {
    try {
        storage().setItem(panelKey(userId), JSON.stringify(preferences))
    } catch {
        // The current layout still works when storage is unavailable.
    }
}
