import { notFound } from '@tanstack/react-router'

import { type DocsLanguage } from './i18n'
import { docsChromeFor, preloadLocale } from './locale-data'
import { getPageMarkdownUrl, isTranslation, translatedLocaleOf } from './markdown'
import { preloadOpenAPIPage } from './openapi-preload'
import { getOGImageUrl, seo } from './social-metadata'
import { source } from './source'

/**
 * Resolves a page from the slugs of the URL, preloads everything it renders and
 * builds its head. Routes import this module on demand, so the page tree and
 * frontmatter stay out of the bundle that every page loads.
 */
export async function loadDocsPage(slugs: string[], lang: DocsLanguage) {
    // Settle the catalog and public copy chunks of this locale before render,
    // so the provider and the chrome read settled promises in the first HTML.
    await preloadLocale(lang)
    const page = source.getPage(slugs, { language: lang })
    if (!page) throw notFound()
    await page.data.preload()
    const hasOperations = Boolean(page.data._openapi?.preload)
    const preloaded = hasOperations ? await preloadOpenAPIPage({ data: slugs }) : undefined
    const translatedLocale = translatedLocaleOf(page)
    if (translatedLocale && translatedLocale !== lang)
        await preloadLocale(translatedLocale as DocsLanguage)
    const enPage = lang === 'en' ? page : source.getPage(slugs, { language: 'en' })
    const frPage = lang === 'fr' ? page : source.getPage(slugs, { language: 'fr' })
    const esPage = lang === 'es' ? page : source.getPage(slugs, { language: 'es' })
    const dePage = lang === 'de' ? page : source.getPage(slugs, { language: 'de' })
    const itPage = lang === 'it' ? page : source.getPage(slugs, { language: 'it' })
    const ptPage = lang === 'pt' ? page : source.getPage(slugs, { language: 'pt' })
    const nlPage = lang === 'nl' ? page : source.getPage(slugs, { language: 'nl' })
    const plPage = lang === 'pl' ? page : source.getPage(slugs, { language: 'pl' })
    const jaPage = lang === 'ja' ? page : source.getPage(slugs, { language: 'ja' })
    const zhPage = lang === 'zh' ? page : source.getPage(slugs, { language: 'zh' })
    const koPage = lang === 'ko' ? page : source.getPage(slugs, { language: 'ko' })
    const idPage = lang === 'id' ? page : source.getPage(slugs, { language: 'id' })
    const ruPage = lang === 'ru' ? page : source.getPage(slugs, { language: 'ru' })
    const trPage = lang === 'tr' ? page : source.getPage(slugs, { language: 'tr' })
    const viPage = lang === 'vi' ? page : source.getPage(slugs, { language: 'vi' })
    const thPage = lang === 'th' ? page : source.getPage(slugs, { language: 'th' })
    const hiPage = lang === 'hi' ? page : source.getPage(slugs, { language: 'hi' })
    const ptPtPage = lang === 'pt-pt' ? page : source.getPage(slugs, { language: 'pt-pt' })
    const arPage = lang === 'ar' ? page : source.getPage(slugs, { language: 'ar' })
    const faPage = lang === 'fa' ? page : source.getPage(slugs, { language: 'fa' })
    const urPage = lang === 'ur' ? page : source.getPage(slugs, { language: 'ur' })
    const hasFr = Boolean(frPage && isTranslation(frPage, 'fr') && enPage !== undefined)
    const hasEs = Boolean(esPage && isTranslation(esPage, 'es') && enPage !== undefined)
    const hasDe = Boolean(dePage && isTranslation(dePage, 'de') && enPage !== undefined)
    const hasIt = Boolean(itPage && isTranslation(itPage, 'it') && enPage !== undefined)
    const hasPt = Boolean(ptPage && isTranslation(ptPage, 'pt') && enPage !== undefined)
    const hasNl = Boolean(nlPage && isTranslation(nlPage, 'nl') && enPage !== undefined)
    const hasPl = Boolean(plPage && isTranslation(plPage, 'pl') && enPage !== undefined)
    const hasJa = Boolean(jaPage && isTranslation(jaPage, 'ja') && enPage !== undefined)
    const hasZh = Boolean(zhPage && isTranslation(zhPage, 'zh') && enPage !== undefined)
    const hasKo = Boolean(koPage && isTranslation(koPage, 'ko') && enPage !== undefined)
    const hasId = Boolean(idPage && isTranslation(idPage, 'id') && enPage !== undefined)
    const hasRu = Boolean(ruPage && isTranslation(ruPage, 'ru') && enPage !== undefined)
    const hasTr = Boolean(trPage && isTranslation(trPage, 'tr') && enPage !== undefined)
    const hasVi = Boolean(viPage && isTranslation(viPage, 'vi') && enPage !== undefined)
    const hasTh = Boolean(thPage && isTranslation(thPage, 'th') && enPage !== undefined)
    const hasHi = Boolean(hiPage && isTranslation(hiPage, 'hi') && enPage !== undefined)
    const hasPtPt = Boolean(ptPtPage && isTranslation(ptPtPage, 'pt-pt') && enPage !== undefined)
    const hasAr = Boolean(arPage && isTranslation(arPage, 'ar') && enPage !== undefined)
    const hasFa = Boolean(faPage && isTranslation(faPage, 'fa') && enPage !== undefined)
    const hasUr = Boolean(urPage && isTranslation(urPage, 'ur') && enPage !== undefined)
    // An untranslated fallback page serves English text at a localized URL: it
    // must not claim a localized canonical or compete with the English original.
    const fallback = lang !== 'en' && !translatedLocale
    const chrome = docsChromeFor(translatedLocale)
    const alternates =
        !fallback &&
        enPage &&
        (hasFr ||
            hasEs ||
            hasDe ||
            hasIt ||
            hasPt ||
            hasNl ||
            hasPl ||
            hasJa ||
            hasZh ||
            hasKo ||
            hasId ||
            hasRu ||
            hasTr ||
            hasVi ||
            hasTh ||
            hasHi ||
            hasPtPt ||
            hasAr ||
            hasFa ||
            hasUr)
            ? [
                  { hrefLang: 'en', href: enPage.url },
                  ...(hasFr && frPage ? [{ hrefLang: 'fr', href: frPage.url }] : []),
                  ...(hasEs && esPage ? [{ hrefLang: 'es', href: esPage.url }] : []),
                  ...(hasDe && dePage ? [{ hrefLang: 'de', href: dePage.url }] : []),
                  ...(hasIt && itPage ? [{ hrefLang: 'it', href: itPage.url }] : []),
                  ...(hasPt && ptPage ? [{ hrefLang: 'pt', href: ptPage.url }] : []),
                  ...(hasNl && nlPage ? [{ hrefLang: 'nl', href: nlPage.url }] : []),
                  ...(hasPl && plPage ? [{ hrefLang: 'pl', href: plPage.url }] : []),
                  ...(hasJa && jaPage ? [{ hrefLang: 'ja', href: jaPage.url }] : []),
                  ...(hasZh && zhPage ? [{ hrefLang: 'zh', href: zhPage.url }] : []),
                  ...(hasKo && koPage ? [{ hrefLang: 'ko', href: koPage.url }] : []),
                  ...(hasId && idPage ? [{ hrefLang: 'id', href: idPage.url }] : []),
                  ...(hasRu && ruPage ? [{ hrefLang: 'ru', href: ruPage.url }] : []),
                  ...(hasTr && trPage ? [{ hrefLang: 'tr', href: trPage.url }] : []),
                  ...(hasVi && viPage ? [{ hrefLang: 'vi', href: viPage.url }] : []),
                  ...(hasTh && thPage ? [{ hrefLang: 'th', href: thPage.url }] : []),
                  ...(hasHi && hiPage ? [{ hrefLang: 'hi', href: hiPage.url }] : []),
                  ...(hasPtPt && ptPtPage ? [{ hrefLang: 'pt-pt', href: ptPtPage.url }] : []),
                  ...(hasAr && arPage ? [{ hrefLang: 'ar', href: arPage.url }] : []),
                  ...(hasFa && faPage ? [{ hrefLang: 'fa', href: faPage.url }] : []),
                  ...(hasUr && urPage ? [{ hrefLang: 'ur', href: urPage.url }] : []),
                  { hrefLang: 'x-default', href: enPage.url },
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
            (translatedLocale as
                | 'fr'
                | 'es'
                | 'de'
                | 'it'
                | 'pt'
                | 'nl'
                | 'pl'
                | 'ja'
                | 'zh'
                | 'ko'
                | 'id'
                | 'ru'
                | 'tr'
                | 'vi'
                | 'th'
                | 'hi'
                | 'pt-pt'
                | 'ar'
                | 'fa'
                | 'ur'
                | undefined) ?? 'en',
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
