/** Normalize a user typed server address to an origin without a trailing slash. */
export function normalizeServerUrl(input: string): string | null {
    const trimmed = input.trim()
    if (trimmed.length === 0) return null
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
    try {
        const url = new URL(withScheme)
        if (url.username.length > 0 || url.password.length > 0) return null
        if (url.pathname !== '/' && url.pathname.length > 0) return null
        return url.origin
    } catch {
        return null
    }
}

export function isLocalOrPrivateHost(serverUrl: string): boolean {
    try {
        const { hostname } = new URL(serverUrl)
        return (
            hostname === 'localhost' ||
            hostname === '127.0.0.1' ||
            hostname === '10.0.2.2' ||
            hostname.endsWith('.local') ||
            hostname.startsWith('192.168.') ||
            hostname.startsWith('10.') ||
            hostname.startsWith('172.')
        )
    } catch {
        return false
    }
}
