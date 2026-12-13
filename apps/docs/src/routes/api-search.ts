import { createFileRoute } from '@tanstack/react-router'
import { createFromSource } from 'fumadocs-core/search/server'

import { isFrenchTranslation } from '@/lib/markdown'
import { source } from '@/lib/source'

/**
 * The French bucket holds only real translations. Untranslated pages fall back
 * to English at render time, but indexing them again under `fr` would double
 * the export with duplicate English content.
 */
const searchSource = Object.create(source) as typeof source
searchSource.getPages = (language?: string) =>
    source.getPages(language).filter(page => page.locale !== 'fr' || isFrenchTranslation(page))

/**
 * Prerendered to `/api/search`. The index is exported at build time and read
 * by the browser, so the search never calls a server. Each locale gets its
 * own tokenizer through `localeMap`.
 */
export const Route = createFileRoute('/api-search')({
    server: {
        handlers: {
            GET: async () => {
                const index = await createFromSource(searchSource, {
                    localeMap: { en: 'english', fr: 'french' },
                }).export()
                return new Response(JSON.stringify(index), {
                    headers: { 'Content-Type': 'application/json; charset=utf-8' },
                })
            },
        },
    },
})
