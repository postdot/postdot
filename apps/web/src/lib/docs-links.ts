/**
 * The single source of truth for links from Studio into the public
 * documentation at https://postdot.app (see apps/docs). Changing the docs
 * domain or a shared page path happens here only; scripts/check-studio-docs-links.ts
 * and docs-links.test.ts fail when any linked path stops resolving to a real
 * page under apps/docs/content/docs.
 */

const DEFAULT_DOCS_ORIGIN = 'https://postdot.app'

export function normalizeDocsOrigin(raw: string | undefined): string {
    const trimmed = raw?.trim()
    if (!trimmed) return DEFAULT_DOCS_ORIGIN
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error(`VITE_POSTDOT_DOCS_ORIGIN must use http or https: ${trimmed}`)
    }
    return parsed.origin
}

/** Public docs origin. Overridable for a staging docs deployment. */
export const POSTDOT_DOCS_ORIGIN: string = normalizeDocsOrigin(
    import.meta.env.VITE_POSTDOT_DOCS_ORIGIN
)

export const DOCS_PATHS = {
    assistant: '/docs/assistant',
    mcp: '/docs/mcp',
    connectYourAgent: '/docs/connect-your-agent',
    /** What a backup holds, where to keep it, and how to restore one. */
    backups: '/docs/operations',
    /** Where the public address that callbacks are built from is configured. */
    providerConfiguration: '/docs/provider-configuration',
} as const

/** Every shared docs path registered in Studio. */
export function registeredDocsPaths(): readonly string[] {
    return Object.values(DOCS_PATHS)
}

export function buildDocsUrl(path: string): string {
    return `${POSTDOT_DOCS_ORIGIN}${path.startsWith('/') ? path : `/${path}`}`
}

export function providerDocsPath(slug: string): string {
    return `/docs/providers/${slug}`
}

export function providerDocsUrl(slug: string): string {
    return buildDocsUrl(providerDocsPath(slug))
}

/**
 * Maps a content file under apps/docs/content/docs to the public URL path it
 * serves, or null when the file serves no base-locale route (localized
 * copies such as `example.fr.mdx`). Route-group segments in parentheses
 * never appear in public URLs, and an `index` file serves its directory.
 */
export function docsPathFromContentFile(relativePath: string): string | null {
    const segments = relativePath.split('/').filter(segment => segment !== '' && segment !== '.')
    const file = segments.pop()
    if (file === undefined || !file.endsWith('.mdx')) return null
    const stem = file.slice(0, -'.mdx'.length)
    // Localized copies live beside the base file as `<slug>.<locale>.mdx`.
    if (/^[a-z0-9-]+\.[a-z]{2}$/i.test(stem)) return null
    const visible = segments.filter(segment => !(segment.startsWith('(') && segment.endsWith(')')))
    if (stem !== 'index') visible.push(stem)
    return `/docs${visible.length > 0 ? `/${visible.join('/')}` : ''}`
}
