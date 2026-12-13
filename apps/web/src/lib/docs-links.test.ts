import { describe, expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import {
    buildDocsUrl,
    DOCS_PATHS,
    docsPathFromContentFile,
    POSTDOT_DOCS_ORIGIN,
    providerDocsUrl,
    registeredDocsPaths,
} from './docs-links'

const docsContentDirectory = join(import.meta.dir, '../../../../apps/docs/content/docs')

function collectAvailableDocsPaths(): Set<string> {
    const available = new Set<string>()
    const files = readdirSync(docsContentDirectory, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => join(entry.parentPath, entry.name))
    for (const file of files) {
        const docsPath = docsPathFromContentFile(
            file.slice(docsContentDirectory.length + 1).replaceAll('\\', '/')
        )
        if (docsPath !== null) available.add(docsPath)
    }
    return available
}

describe('docs links', () => {
    test('the origin is the production docs site unless explicitly overridden', () => {
        expect(POSTDOT_DOCS_ORIGIN).toBe(
            import.meta.env.VITE_POSTDOT_DOCS_ORIGIN?.replace(/\/+$/, '') ?? 'https://postdot.app'
        )
        expect(buildDocsUrl('/docs/mcp')).toBe(`${POSTDOT_DOCS_ORIGIN}/docs/mcp`)
        expect(buildDocsUrl('docs/mcp')).toBe(`${POSTDOT_DOCS_ORIGIN}/docs/mcp`)
    })

    test('every registered path resolves to a real docs page', () => {
        const available = collectAvailableDocsPaths()
        const missing = registeredDocsPaths().filter(path => !available.has(path))
        expect(missing).toEqual([])
    })

    test('provider guides stay under the providers section', () => {
        for (const [slug, path] of Object.entries(DOCS_PATHS.providers)) {
            expect(path as string).toBe(`/docs/providers/${slug}`)
            expect(providerDocsUrl(slug as keyof typeof DOCS_PATHS.providers)).toBe(
                `${POSTDOT_DOCS_ORIGIN}/docs/providers/${slug}`
            )
        }
    })

    test('content files map to public paths without route groups or locales', () => {
        expect(docsPathFromContentFile('(guides)/(studio)/providers/bluesky.mdx')).toBe(
            '/docs/providers/bluesky'
        )
        expect(docsPathFromContentFile('(guides)/(studio)/providers/index.mdx')).toBe(
            '/docs/providers'
        )
        expect(docsPathFromContentFile('(guides)/index.mdx')).toBe('/docs')
        expect(docsPathFromContentFile('(developers)/(clients)/mcp.mdx')).toBe('/docs/mcp')
        expect(docsPathFromContentFile('(guides)/(studio)/providers/bluesky.fr.mdx')).toBeNull()
        expect(docsPathFromContentFile('meta.json')).toBeNull()
    })
})
