import { createFileRoute } from '@tanstack/react-router'
import { createFromSource } from 'fumadocs-core/search/server'

import { isTranslation } from '@/lib/markdown'
import { source } from '@/lib/source'

/**
 * Each non-English bucket holds only real translations. Untranslated pages
 * fall back to English at render time, but indexing them again under `fr`,
 * `es`, `de`, `it`, `pt`, `nl` or `pl` would double the export with duplicate English content.
 */
const searchSource = Object.create(source) as typeof source
searchSource.getPages = (language?: string) =>
    source
        .getPages(language)
        .filter(
            page =>
                page.locale === 'en' ||
                page.locale === undefined ||
                isTranslation(page, page.locale)
        )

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
                    localeMap: {
                        en: 'english',
                        fr: 'french',
                        es: 'spanish',
                        de: 'german',
                        it: 'italian',
                        pt: 'portuguese',
                        nl: 'dutch',
                        // ZBSearch has no Polish, Thai, Persian or Urdu stemmer; multilingual
                        // keeps their tokens whole.
                        pl: 'multilingual',
                        th: 'multilingual',
                        ru: 'russian',
                        tr: 'turkish',
                        vi: 'vietnamese',
                        hi: 'indian',
                        'pt-pt': 'portuguese',
                        ar: 'arabic',
                        fa: 'multilingual',
                        ur: 'multilingual',
                    },
                }).export()
                return new Response(JSON.stringify(index), {
                    headers: { 'Content-Type': 'application/json; charset=utf-8' },
                })
            },
        },
    },
})
