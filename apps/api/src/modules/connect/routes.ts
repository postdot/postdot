import type { ChannelConnectionLink } from '@postdot/db'
import { Elysia } from 'elysia'

import { platformLabel } from '../../providers/diagnostic-hosts'
import { FixedWindowRateLimiter, rateLimitKey } from '../rate-limit'
import { acceptLanguageTags, reviewPageLocale } from '../review/copy'
import { connectPageText, type ConnectPageText } from './copy'
import { renderConnectPage, type ConnectPageContent } from './page'
import type { ConnectionLinkService } from './service'

/**
 * The page behind a connection link.
 *
 * Opening it changes nothing, so a chat that previews links cannot spend one. Pressing the button
 * starts the same authorization as the web app, and the provider's answer comes back here.
 */

const pageHeaders = {
    'cache-control': 'no-store',
    'content-security-policy':
        "default-src 'none'; img-src data:; font-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    'content-type': 'text/html; charset=utf-8',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'x-robots-tag': 'noindex, nofollow, noarchive',
} as const

function fill(template: string, values: Readonly<Record<string, string>>): string {
    return template.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole)
}

function sameOrigin(request: Request, origin: string): boolean {
    const site = request.headers.get('sec-fetch-site')
    if (site !== null) return site === 'same-origin'
    const sent = request.headers.get('origin')
    return sent === null || sent === origin
}

function httpAddress(value: unknown): string | null {
    if (typeof value !== 'string') return null
    try {
        const url = new URL(value)
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null
    } catch {
        return null
    }
}

export function createConnectPageRoutes(options: {
    readonly links: ConnectionLinkService
    readonly dispatch: (request: Request) => Promise<Response>
    readonly now?: () => number
}) {
    const { links, dispatch } = options
    const now = options.now ?? Date.now
    const limiter = new FixedWindowRateLimiter(60, 60 * 1_000)
    const starts = new FixedWindowRateLimiter(10, 60 * 1_000)

    function page(
        request: Request,
        content: (text: ConnectPageText) => ConnectPageContent,
        init: { readonly status?: number; readonly cookie?: string } = {}
    ): Response {
        const locale = reviewPageLocale(acceptLanguageTags(request.headers.get('accept-language')))
        const headers = new Headers(pageHeaders)
        if (init.cookie !== undefined) headers.set('set-cookie', init.cookie)
        return new Response(renderConnectPage(locale, content(connectPageText(locale))), {
            status: init.status ?? 200,
            headers,
        })
    }

    // Isolated, so a Latin name does not turn the quotes of an Arabic sentence around.
    const isolate = (value: string) => `\u2068${value}\u2069`
    const names = (link: ChannelConnectionLink) => ({
        platform: isolate(platformLabel(link.providerId) ?? link.providerId),
        person: isolate(link.createdByName),
        channel: isolate(link.channelName),
        project: isolate(link.projectName),
        host: isolate(new URL(links.origin).host),
    })

    const gone = (request: Request) =>
        page(request, text => ({ heading: text.gone, paragraphs: [text.goneHint] }), {
            status: 404,
        })

    function limited(request: Request, limit: FixedWindowRateLimiter): Response | null {
        if (limit.allow(rateLimitKey(request, 'connect-page'), now())) return null
        return page(request, text => ({ heading: text.rateLimited, paragraphs: [] }), {
            status: 429,
        })
    }

    function outcomeSentence(text: ConnectPageText, outcome: string): string {
        if (outcome === 'authorization_denied') return text.denied
        if (outcome === 'provider_unavailable') return text.unavailable
        if (outcome === 'publisher_exists') return text.occupied
        return text.failed
    }

    const connected = (request: Request) =>
        page(request, text => ({ heading: text.connected, paragraphs: [text.connectedHint] }))

    function invitation(request: Request, link: ChannelConnectionLink, action: string) {
        const values = names(link)
        return page(request, text => ({
            heading: fill(text.heading, values),
            alert:
                link.lastOutcome === null
                    ? undefined
                    : fill(outcomeSentence(text, link.lastOutcome), values),
            paragraphs: [fill(text.request, values), fill(text.meaning, values)],
            form: {
                action,
                button: link.lastOutcome === null ? fill(text.proceed, values) : text.retry,
            },
            note: text.unexpected,
        }))
    }

    async function start(request: Request, link: ChannelConnectionLink, action: string) {
        if (!sameOrigin(request, links.origin)) return new Response('Forbidden', { status: 403 })
        const refused = limited(request, starts)
        if (refused) return refused
        const cookie = await links.bindBrowser(link)
        const answer = await dispatch(links.request(link, '/connect', link.input))
        const body = (await answer.json().catch(() => null)) as {
            readonly authorizationUrl?: unknown
            readonly url?: unknown
            readonly error?: { readonly code?: unknown }
        } | null
        const address = answer.ok ? httpAddress(body?.authorizationUrl ?? body?.url) : null
        if (address === null) {
            const code = body?.error?.code
            const outcome = typeof code === 'string' ? code : 'failed'
            await links.store.settle(link.id, outcome)
            return invitation(request, { ...link, lastOutcome: outcome }, action)
        }
        await links.store.rememberAttempt(link.id)
        // A form may only lead to this site, redirects included, so the page itself moves on.
        return page(
            request,
            text => ({
                heading: fill(text.leaving, names(link)),
                paragraphs: [],
                next: { address, label: fill(text.proceed, names(link)) },
            }),
            { cookie }
        )
    }

    const open = (link: ChannelConnectionLink) => link.expiresAt > now()

    async function pageChoice(
        request: Request,
        link: ChannelConnectionLink,
        selection: string,
        after: string | null
    ): Promise<Response> {
        const query = new URLSearchParams({ selection, ...(after === null ? {} : { after }) })
        const answer = await dispatch(links.request(link, `/pages?${query}`))
        const body = answer.ok
            ? ((await answer.json()) as {
                  readonly pages: readonly {
                      readonly id: string
                      readonly name: string
                      readonly hasPublishTask: boolean
                  }[]
                  readonly nextCursor: string | null
              })
            : null
        const action = `/connect/result/${link.id}`
        if (body === null) {
            await links.store.settle(link.id, 'failed')
            return invitation(request, { ...link, lastOutcome: 'failed' }, action)
        }
        const pages = body.pages.filter(item => item.hasPublishTask)
        return page(request, text => ({
            heading: pages.length === 0 ? text.noPages : text.choosePage,
            paragraphs: [],
            choices:
                pages.length === 0
                    ? undefined
                    : {
                          action,
                          hidden: { selection, ...(after === null ? {} : { after }) },
                          name: 'page',
                          items: pages.map(item => ({ value: item.id, label: item.name })),
                          button: text.usePage,
                      },
            more:
                body.nextCursor === null
                    ? undefined
                    : {
                          address: `${action}?${new URLSearchParams({ selection, after: body.nextCursor })}`,
                          label: text.morePages,
                      },
        }))
    }

    return new Elysia()
        .get('/connect/:token', { detail: { hide: true } }, async ({ params, request }) => {
            const refused = limited(request, limiter)
            if (refused) return refused
            const link = await links.store.findByToken(params.token)
            if (link === null || (link.connectedAt === null && !open(link))) return gone(request)
            if (link.connectedAt !== null) return connected(request)
            return invitation(request, link, `/connect/${params.token}`)
        })
        .post('/connect/:token', { detail: { hide: true } }, async ({ params, request }) => {
            const link = await links.store.findByToken(params.token)
            if (link === null || link.connectedAt !== null || !open(link)) return gone(request)
            return start(request, link, `/connect/${params.token}`)
        })
        .get('/connect/result/:id', { detail: { hide: true } }, async ({ params, request }) => {
            const refused = limited(request, limiter)
            if (refused) return refused
            const link = await links.forBrowser(request, params.id)
            if (link === null) return gone(request)
            if (link.connectedAt !== null) return connected(request)
            if (!open(link)) return gone(request)
            const query = new URL(request.url).searchParams
            const selection = query.get('selection')
            if (selection !== null && link.lastOutcome === null)
                return pageChoice(request, link, selection, query.get('after'))
            return invitation(request, link, `/connect/result/${link.id}`)
        })
        .post('/connect/result/:id', { detail: { hide: true } }, async ({ params, request }) => {
            const link = await links.forBrowser(request, params.id)
            if (link === null || link.connectedAt !== null || !open(link)) return gone(request)
            const form = new URLSearchParams(await request.text())
            const pageId = form.get('page')
            const selection = form.get('selection')
            if (pageId === null || selection === null)
                return start(request, link, `/connect/result/${link.id}`)
            if (!sameOrigin(request, links.origin))
                return new Response('Forbidden', { status: 403 })
            const after = form.get('after')
            const answer = await dispatch(
                links.request(link, '/select', {
                    selection,
                    pageId,
                    ...(after === null ? {} : { after }),
                })
            )
            const error = answer.ok
                ? null
                : ((await answer.json().catch(() => null)) as {
                      readonly error?: { readonly code?: unknown }
                  } | null)
            const outcome = answer.ok
                ? 'connected'
                : typeof error?.error?.code === 'string'
                  ? error.error.code
                  : 'failed'
            await links.store.settle(link.id, outcome)
            if (outcome === 'connected') links.notifyConnected(link)
            return new Response(null, {
                status: 303,
                headers: { ...pageHeaders, location: `/connect/result/${link.id}` },
            })
        })
}
