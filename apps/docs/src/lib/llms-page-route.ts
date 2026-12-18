import { defaultLocale, localizePath, type DocsLanguage } from './i18n'
import { docsLlms } from './llms'
import { source } from './source'

/**
 * What a Markdown route answers for a page or a language that does not exist.
 *
 * These are server handlers, so a thrown `notFound()` is not a 404: it reaches
 * the framework as an unhandled error and the client sees a 500. A route that
 * speaks in files answers the same way about a missing one.
 */
export function notFoundResponse() {
    return new Response('Not Found\n', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
}

/**
 * English has no prefixed Markdown URL: `/llms-page/en/docs/…` names the same
 * resource as `/llms-page/docs/…`, so it moves there instead of existing twice.
 *
 * The locale sits after `/llms-page`, not at the start of the path, so only the
 * part the router actually localizes goes through `localizePath`; handing it
 * the whole pathname would leave `/en` in place and redirect to itself.
 */
export function redirectWithoutLocalePrefix(request: Request) {
    const url = new URL(request.url)
    const prefix = '/llms-page'
    const rest = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : url.pathname
    return new Response(null, {
        status: 301,
        headers: { Location: `${prefix}${localizePath(rest, defaultLocale)}${url.search}` },
    })
}

/**
 * Markdown of one page. Prerendered by `vite.config.ts` to `/llms.mdx/docs/<slug>/content.md`
 * (English) or `/llms.mdx/<locale>/docs/<slug>/content.md` (translated pages).
 */
export async function respondWithPageMarkdown(slugs: string[], lang: DocsLanguage = 'en') {
    const page = source.getPage(slugs, { language: lang })
    if (!page) return notFoundResponse()
    return new Response(await docsLlms.page(page), {
        headers: {
            'Content-Type': 'text/markdown; charset=utf-8',
            'X-Robots-Tag': 'noindex',
        },
    })
}
