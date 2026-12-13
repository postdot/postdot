import { notFound } from '@tanstack/react-router'

import type { DocsLanguage } from './i18n'
import { docsLlms } from './llms'
import { source } from './source'

/**
 * Markdown of one page. Prerendered by `vite.config.ts` to `/llms.mdx/docs/<slug>/content.md`
 * (English) or `/llms.mdx/fr/docs/<slug>/content.md` (translated French pages).
 */
export async function respondWithPageMarkdown(slugs: string[], lang: DocsLanguage = 'en') {
    const page = source.getPage(slugs, { language: lang })
    if (!page) throw notFound()
    return new Response(await docsLlms.page(page), {
        headers: {
            'Content-Type': 'text/markdown; charset=utf-8',
            'X-Robots-Tag': 'noindex',
        },
    })
}
