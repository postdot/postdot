import { siteUrl } from './social-metadata'

interface MarkdownPage {
    slugs: string[]
    locale?: string
    path?: string
}

/**
 * A page with its own French file keeps its Markdown under `/llms.mdx/fr/`;
 * a fallback page has no French file, so its English Markdown is the honest
 * resource and the English path stays canonical.
 */
export function isFrenchTranslation(page: MarkdownPage) {
    return page.locale === 'fr' && (page.path ?? '').includes('.fr.')
}

export function getPageMarkdownUrl(page: MarkdownPage) {
    const segments = [...page.slugs, 'content.md'].map(encodeURIComponent).join('/')
    return isFrenchTranslation(page)
        ? `/llms.mdx/fr/docs/${segments}`
        : `/llms.mdx/docs/${segments}`
}

/** Absolute address of a page's Markdown, for a prompt an external assistant reads. */
export function getPageMarkdownAbsoluteUrl(page: MarkdownPage) {
    return `${siteUrl}${getPageMarkdownUrl(page)}`
}
