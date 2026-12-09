import { siteUrl } from './social-metadata'

export function getPageMarkdownUrl(page: { slugs: string[] }) {
    return `/llms.mdx/docs/${[...page.slugs, 'content.md'].map(encodeURIComponent).join('/')}`
}

/** Absolute address of a page's Markdown, for a prompt an external assistant reads. */
export function getPageMarkdownAbsoluteUrl(page: { slugs: string[] }) {
    return `${siteUrl}${getPageMarkdownUrl(page)}`
}
