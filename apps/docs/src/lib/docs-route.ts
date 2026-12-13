import { notFound } from '@tanstack/react-router'

import { deDocsChrome } from './de-catalog'
import { esDocsChrome } from './es-catalog'
import { frDocsChrome } from './fr-catalog'
import type { DocsLanguage } from './i18n'
import { itDocsChrome } from './it-catalog'
import { getPageMarkdownUrl, isTranslation, translatedLocaleOf } from './markdown'
import { nlDocsChrome } from './nl-catalog'
import { preloadOpenAPIPage } from './openapi-preload'
import { plDocsChrome } from './pl-catalog'
import { ptDocsChrome } from './pt-catalog'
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
    const translatedLocale = translatedLocaleOf(page)
    const enPage = lang === 'en' ? page : source.getPage(slugs, { language: 'en' })
    const frPage = lang === 'fr' ? page : source.getPage(slugs, { language: 'fr' })
    const esPage = lang === 'es' ? page : source.getPage(slugs, { language: 'es' })
    const dePage = lang === 'de' ? page : source.getPage(slugs, { language: 'de' })
    const itPage = lang === 'it' ? page : source.getPage(slugs, { language: 'it' })
    const ptPage = lang === 'pt' ? page : source.getPage(slugs, { language: 'pt' })
    const nlPage = lang === 'nl' ? page : source.getPage(slugs, { language: 'nl' })
    const plPage = lang === 'pl' ? page : source.getPage(slugs, { language: 'pl' })
    const hasFr = Boolean(frPage && isTranslation(frPage, 'fr') && enPage !== undefined)
    const hasEs = Boolean(esPage && isTranslation(esPage, 'es') && enPage !== undefined)
    const hasDe = Boolean(dePage && isTranslation(dePage, 'de') && enPage !== undefined)
    const hasIt = Boolean(itPage && isTranslation(itPage, 'it') && enPage !== undefined)
    const hasPt = Boolean(ptPage && isTranslation(ptPage, 'pt') && enPage !== undefined)
    const hasNl = Boolean(nlPage && isTranslation(nlPage, 'nl') && enPage !== undefined)
    const hasPl = Boolean(plPage && isTranslation(plPage, 'pl') && enPage !== undefined)
    // An untranslated fallback page serves English text at a localized URL: it
    // must not claim a localized canonical or compete with the English original.
    const fallback = lang !== 'en' && !translatedLocale
    const chrome =
        translatedLocale === 'fr'
            ? frDocsChrome
            : translatedLocale === 'es'
              ? esDocsChrome
              : translatedLocale === 'de'
                ? deDocsChrome
                : translatedLocale === 'it'
                  ? itDocsChrome
                  : translatedLocale === 'pt'
                    ? ptDocsChrome
                    : translatedLocale === 'nl'
                      ? nlDocsChrome
                      : translatedLocale === 'pl'
                        ? plDocsChrome
                        : null
    const alternates =
        !fallback && enPage && (hasFr || hasEs || hasDe || hasIt || hasPt || hasNl || hasPl)
            ? [
                  { hreflang: 'en', href: enPage.url },
                  ...(hasFr && frPage ? [{ hreflang: 'fr', href: frPage.url }] : []),
                  ...(hasEs && esPage ? [{ hreflang: 'es', href: esPage.url }] : []),
                  ...(hasDe && dePage ? [{ hreflang: 'de', href: dePage.url }] : []),
                  ...(hasIt && itPage ? [{ hreflang: 'it', href: itPage.url }] : []),
                  ...(hasPt && ptPage ? [{ hreflang: 'pt', href: ptPage.url }] : []),
                  ...(hasNl && nlPage ? [{ hreflang: 'nl', href: nlPage.url }] : []),
                  ...(hasPl && plPage ? [{ hreflang: 'pl', href: plPage.url }] : []),
                  { hreflang: 'x-default', href: enPage.url },
              ]
            : undefined
    const head = seo({
        title: page.data.title,
        // Generated API pages have no authored description: say what the operation is.
        description:
            page.data.description ||
            (page.data._openapi?.method
                ? chrome
                    ? chrome.apiDescription(page.data.title, String(page.data._openapi.method))
                    : `${page.data.title}. Postdot HTTP API reference, ${page.data._openapi.method} operation.`
                : ''),
        image: getOGImageUrl(page.slugs, translatedLocale ?? 'en'),
        path: page.url,
        canonicalPath: fallback ? enPage?.url : undefined,
        robots: fallback ? 'noindex, follow' : undefined,
        locale:
            (translatedLocale as 'fr' | 'es' | 'de' | 'it' | 'pt' | 'nl' | 'pl' | undefined) ??
            'en',
        alternates,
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
