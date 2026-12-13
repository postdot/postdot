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
    const translated = isFrenchTranslation(page)
    const enPage = lang === 'en' ? page : source.getPage(slugs, { language: 'en' })
    const frPage = lang === 'fr' ? page : source.getPage(slugs, { language: 'fr' })
    const hasFr = (frPage ? isFrenchTranslation(frPage) : false) && enPage !== undefined
    // An untranslated fallback page serves English text at a French URL: it must
    // not claim a French canonical or compete with the English original.
    const fallbackFr = lang === 'fr' && !translated
    const head = seo({
        title: page.data.title,
        // Generated API pages have no authored description: say what the operation is.
        description:
            page.data.description ||
            (page.data._openapi?.method
                ? translated
                    ? frDocsChrome.apiDescription(
                          page.data.title,
                          String(page.data._openapi.method)
                      )
                    : `${page.data.title}. Postdot HTTP API reference, ${page.data._openapi.method} operation.`
                : ''),
        image: getOGImageUrl(page.slugs, translated ? 'fr' : 'en'),
        path: page.url,
        canonicalPath: fallbackFr ? enPage?.url : undefined,
        robots: fallbackFr ? 'noindex, follow' : undefined,
        locale: translated ? 'fr' : 'en',
        alternates:
            hasFr && enPage && frPage
                ? [
                      { hreflang: 'en', href: enPage.url },
                      { hreflang: 'fr', href: frPage.url },
                      { hreflang: 'x-default', href: enPage.url },
                  ]
                : undefined,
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
