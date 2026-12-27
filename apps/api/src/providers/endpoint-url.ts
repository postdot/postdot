/**
 * Returns true when `value` failed origin-only normalization solely because it
 * carries a non-root path: stripping the path to `url.origin` satisfies
 * `normalizeOrigin`, and the URL carries no credentials, query, or fragment.
 */
export function hasUnsupportedEndpointPath(
    value: string,
    normalizeOrigin: (origin: string) => string
): boolean {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value) return false
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        return false
    }
    if (url.username.length > 0 || url.password.length > 0) return false
    if (url.search.length > 0 || url.hash.length > 0) return false
    if (url.pathname === '/' || url.pathname === '') return false
    try {
        normalizeOrigin(url.origin)
        return true
    } catch {
        return false
    }
}
