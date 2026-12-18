import { describe, expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import {
    buildDocsUrl,
    docsPathFromContentFile,
    normalizeDocsOrigin,
    POSTDOT_DOCS_ORIGIN,
    providerDocsPath,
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
    test('normalizes and validates the docs origin', () => {
        expect(normalizeDocsOrigin(undefined)).toBe('https://postdot.app')
        expect(normalizeDocsOrigin('')).toBe('https://postdot.app')
        expect(normalizeDocsOrigin('https://staging.postdot.app/docs/')).toBe(
            'https://staging.postdot.app'
        )
        expect(() => normalizeDocsOrigin('javascript:alert(1)')).toThrow()
        expect(buildDocsUrl('/docs/mcp')).toBe(`${POSTDOT_DOCS_ORIGIN}/docs/mcp`)
        expect(buildDocsUrl('docs/mcp')).toBe(`${POSTDOT_DOCS_ORIGIN}/docs/mcp`)
        expect(providerDocsPath('example')).toBe('/docs/providers/example')
        expect(providerDocsUrl('example')).toBe(`${POSTDOT_DOCS_ORIGIN}/docs/providers/example`)
    })

    test('every registered shared docs path resolves to a real docs page', () => {
        const available = collectAvailableDocsPaths()
        const missing = registeredDocsPaths().filter(path => !available.has(path))
        expect(missing).toEqual([])
    })

    test('content files map to public paths without route groups or locales', () => {
        expect(docsPathFromContentFile('(guides)/(studio)/providers/example.mdx')).toBe(
            '/docs/providers/example'
        )
        expect(docsPathFromContentFile('(guides)/(studio)/providers/index.mdx')).toBe(
            '/docs/providers'
        )
        expect(docsPathFromContentFile('(guides)/index.mdx')).toBe('/docs')
        expect(docsPathFromContentFile('(developers)/(clients)/mcp.mdx')).toBe('/docs/mcp')
        expect(docsPathFromContentFile('(guides)/(studio)/providers/example.fr.mdx')).toBeNull()
        expect(docsPathFromContentFile('meta.json')).toBeNull()
    })
})
