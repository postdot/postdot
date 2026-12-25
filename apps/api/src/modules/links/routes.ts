import { linksPageNameProblem, normalizeLinksPageName, type LinksPage } from '@postdot/core'
import type { IdentityImageStore, LinksPageStore } from '@postdot/db'
import { Elysia } from 'elysia'

import { FixedWindowRateLimiter, rateLimitKey } from '../rate-limit'
import { acceptLanguageTags, reviewPageLocale } from '../review/copy'
import { renderLinksPageNotice } from './page'
import type { LinksPageRenderer } from './render'

/**
 * The public page of links of a project, at `/l/<name>`.
 *
 * No account, no cookie, no JavaScript. Whether the page is on is read at every visit, so
 * turning it off answers 404 at once, browsers included: they may keep a copy but must ask
 * before showing it. What the page says is written at most once a minute.
 */

const htmlHeaders = {
    'cache-control': 'no-cache',
    'content-security-policy':
        "default-src 'none'; img-src 'self' data:; font-src 'self'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
    'content-type': 'text/html; charset=utf-8',
    'referrer-policy': 'strict-origin-when-cross-origin',
    vary: 'accept-language',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
} as const
// Said aloud: the installation keeps search engines out of everything that says nothing.
const listed = { 'x-robots-tag': 'all' } as const
const unlisted = { 'x-robots-tag': 'noindex, nofollow, noarchive' } as const

const keptForMs = 60_000
const keptPages = 500

export function createLinksPageRoutes(options: {
    readonly store: LinksPageStore
    readonly render: LinksPageRenderer
    readonly identityImages: Pick<IdentityImageStore, 'open'>
    readonly now?: () => number
}) {
    const { store, render, identityImages } = options
    const now = options.now ?? Date.now
    // A page is read by strangers, who may share one address behind an operator or a proxy.
    const limiter = new FixedWindowRateLimiter(600, 60_000)
    const kept = new Map<string, { readonly until: number; readonly html: Promise<string> }>()

    function notice(request: Request, problem: 'closed' | 'tooMany'): Response {
        const locale = reviewPageLocale(acceptLanguageTags(request.headers.get('accept-language')))
        return new Response(renderLinksPageNotice(problem, locale), {
            status: problem === 'closed' ? 404 : 429,
            headers: { ...htmlHeaders, ...unlisted, 'cache-control': 'no-store' },
        })
    }

    /** The page of this name, or what to answer instead. */
    async function find(request: Request, typed: string, rest = ''): Promise<LinksPage | Response> {
        if (!limiter.allow(rateLimitKey(request, 'links-page'), now()))
            return notice(request, 'tooMany')
        const name = normalizeLinksPageName(typed)
        if (linksPageNameProblem(name) !== null) return notice(request, 'closed')
        const page = await store.open(name)
        const elsewhere = page === null ? await store.forwarded(name, now()) : name
        if (elsewhere === null) return notice(request, 'closed')
        if (page !== null && name === typed) return page
        // Temporary: the name may belong to somebody else after a while.
        return new Response(null, {
            status: 302,
            headers: { location: `/l/${elsewhere}${rest}`, 'cache-control': 'no-store' },
        })
    }

    function written(page: LinksPage, locale: ReturnType<typeof reviewPageLocale>) {
        const key = `${page.projectId}:${page.revision}:${locale}`
        const at = now()
        const found = kept.get(key)
        if (found !== undefined && found.until > at) return found.html
        const html = render({
            projectId: page.projectId,
            name: page.name,
            content: page.content,
            locale,
        })
        kept.delete(key)
        kept.set(key, { until: at + keptForMs, html })
        html.catch(() => kept.delete(key))
        if (kept.size > keptPages) kept.delete(kept.keys().next().value!)
        return html
    }

    return new Elysia({ name: 'postdot-links-page' })
        .get('/l/:name', { detail: { hide: true } }, async ({ params, request }) => {
            const page = await find(request, params.name)
            if (page instanceof Response) return page
            const locale = reviewPageLocale(
                acceptLanguageTags(request.headers.get('accept-language'))
            )
            return new Response(await written(page, locale), {
                headers: { ...htmlHeaders, ...(page.content.allowIndexing ? listed : unlisted) },
            })
        })
        .get('/l/:name/image', { detail: { hide: true } }, async ({ params, request }) => {
            const page = await find(request, params.name, '/image')
            if (page instanceof Response) return page
            const sha256 = (await store.project(page.projectId))?.imageSha256 ?? null
            const image = sha256 === null ? null : await identityImages.open(sha256)
            if (image === null) return notice(request, 'closed')
            const headers = {
                'cache-control': 'no-cache',
                'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
                etag: `"${sha256}"`,
                'x-content-type-options': 'nosniff',
            }
            if (request.headers.get('if-none-match') === headers.etag)
                return new Response(null, { status: 304, headers })
            return new Response(new Uint8Array(image.bytes), {
                headers: { ...headers, 'content-type': image.contentType },
            })
        })
}
