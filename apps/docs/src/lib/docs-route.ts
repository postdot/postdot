import { notFound } from '@tanstack/react-router'

import { frDocsChrome } from './fr-catalog'
import type { DocsLanguage } from './i18n'
import { getPageMarkdownUrl, isFrenchTranslation } from './markdown'
import { preloadOpenAPIPage } from './openapi-preload'
import { getOGImageUrl, seo } from './social-metadata'
import { source } from './source'

/**
 * Resolves a page from the slugs of the URL, preloads everything it renders and
 * builds its head. Routes import this module on demand, so the page tree and
 * frontmatter stay out of the bundle that every page loads.
 */
export async function loadDocsPage(slugs: string[], lang: DocsLanguage) {
    const page = source.getPage(slugs, { language: lang })
    if (!page) throw notFound()
    await page.data.preload()
    const hasOperations = Boolean(page.data._openapi?.preload)
    const preloaded = hasOperations ? await preloadOpenAPIPage({ data: slugs }) : undefined
    const head = seo({
        title: page.data.title,
        // Generated API pages have no authored description: say what the operation is.
        description:
            page.data.description ||
            (page.data._openapi?.method
                ? lang === 'fr'
                    ? frDocsChrome.apiDescription(
                          page.data.title,
                          String(page.data._openapi.method)
                      )
                    : `${page.data.title}. Postdot HTTP API reference, ${page.data._openapi.method} operation.`
                : ''),
        image: getOGImageUrl(page.slugs, isFrenchTranslation(page) ? 'fr' : 'en'),
        path: page.url,
    })
    return {
        slugs,
        lang,
        preloaded,
        head: {
            ...head,
            links: [
                ...head.links,
                { rel: 'alternate', type: 'text/markdown', href: getPageMarkdownUrl(page) },
            ],
        },
    }
}
