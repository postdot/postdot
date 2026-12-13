/**
 * The single source of truth for links from Studio into the public
 * documentation at https://postdot.app (see apps/docs). Changing the docs
 * domain or a page path happens here only; scripts/check-studio-docs-links.ts
 * and docs-links.test.ts fail when a registered path stops resolving to a
 * real page under apps/docs/content/docs.
 *
 * Only providers whose guide exists on `main` are registered. A provider
 * without a guide yet (for example Micropub) joins this list together with
 * its documentation page, never before it.
 */

/** Public docs origin. Overridable for a staging docs deployment. */
export const POSTDOT_DOCS_ORIGIN: string = (
    import.meta.env.VITE_POSTDOT_DOCS_ORIGIN ?? 'https://postdot.app'
).replace(/\/+$/, '')

export const DOCS_PATHS = {
    mcp: '/docs/mcp',
    connectYourAgent: '/docs/connect-your-agent',
    providers: {
        bluesky: '/docs/providers/bluesky',
        devto: '/docs/providers/devto',
        discord: '/docs/providers/discord',
        discourse: '/docs/providers/discourse',
        ghost: '/docs/providers/ghost',
        hashnode: '/docs/providers/hashnode',
        instagram: '/docs/providers/instagram',
        linkedin: '/docs/providers/linkedin',
        mastodon: '/docs/providers/mastodon',
        matrix: '/docs/providers/matrix',
        misskey: '/docs/providers/misskey',
        slack: '/docs/providers/slack',
        wordpress: '/docs/providers/wordpress',
        x: '/docs/providers/x',
        youtube: '/docs/providers/youtube',
    },
} as const

export type ProviderDocsSlug = keyof typeof DOCS_PATHS.providers

/** Every registered docs path, top-level guides first. */
export function registeredDocsPaths(): readonly string[] {
    return [DOCS_PATHS.mcp, DOCS_PATHS.connectYourAgent, ...Object.values(DOCS_PATHS.providers)]
}

export function buildDocsUrl(path: string): string {
    return `${POSTDOT_DOCS_ORIGIN}${path.startsWith('/') ? path : `/${path}`}`
}

export function providerDocsUrl(slug: ProviderDocsSlug): string {
    return buildDocsUrl(DOCS_PATHS.providers[slug])
}

/**
 * Maps a content file under apps/docs/content/docs to the public URL path it
 * serves, or null when the file serves no base-locale route (localized
 * copies such as `bluesky.fr.mdx`). Route-group segments in parentheses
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
