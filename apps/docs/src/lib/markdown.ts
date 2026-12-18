import { siteUrl } from './social-metadata'

interface MarkdownPage {
    slugs: string[]
    locale?: string
    path?: string
}

/**
 * A page with its own file in a non-English locale keeps its Markdown under
 * `/llms.mdx/<locale>/`; a fallback page has no such file, so its English
 * Markdown is the honest resource and the English path stays canonical.
 */
export function isTranslation(page: MarkdownPage, locale: string) {
    return page.locale === locale && (page.path ?? '').includes(`.${locale}.`)
}

/** The locale a page is really written in, when it has a file of its own. */
export function translatedLocaleOf(page: MarkdownPage): string | undefined {
    if (!page.locale || page.locale === 'en') return undefined
    return isTranslation(page, page.locale) ? page.locale : undefined
}

export function isFrenchTranslation(page: MarkdownPage) {
    return isTranslation(page, 'fr')
}

export function getPageMarkdownUrl(page: MarkdownPage) {
    const segments = [...page.slugs, 'content.md'].map(encodeURIComponent).join('/')
    const locale = translatedLocaleOf(page)
    return locale ? `/llms.mdx/${locale}/docs/${segments}` : `/llms.mdx/docs/${segments}`
}

/** Absolute address of a page's Markdown, for a prompt an external assistant reads. */
export function getPageMarkdownAbsoluteUrl(page: MarkdownPage) {
    return `${siteUrl}${getPageMarkdownUrl(page)}`
}
