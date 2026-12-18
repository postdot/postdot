import type { PublicationReviewLinkView, ReviewLinkDestination } from '@postdot/db'
import { Elysia } from 'elysia'

import { platformLabel } from '../../providers/diagnostic-hosts'
import type { MediaPublicDelivery } from '../media/public-delivery'
import { FixedWindowRateLimiter, rateLimitKey } from '../rate-limit'
import {
    acceptLanguageTags,
    formatReviewDate,
    reviewPageLocale,
    reviewPageText,
    type ReviewPageLocale,
    type ReviewPageText,
} from './copy'
import { serveReviewFont } from './fonts'
import {
    renderReviewPage,
    type ReviewPageDestination,
    type ReviewPageMedia,
    type ReviewPageModel,
} from './page'

/**
 * The public review page and the two decisions it offers.
 *
 * The token in the path is the whole capability: no cookie, no account, nothing
 * else to guess. The page answers with the one publication its request is about
 * and nothing beyond it, carries `noindex` and no referrer, and is rate limited
 * per client so a link cannot be enumerated through the same door.
 */

export interface ReviewPageRoutesOptions {
    readonly manualStore: {
        loadPublicationReviewLinkView: (token: string) => Promise<PublicationReviewLinkView | null>
        decidePublicationReviewLink: (input: {
            readonly token: string
            readonly decision: 'approved' | 'changes_requested'
            readonly comment?: string | null
        }) => Promise<'approved' | 'changes_requested' | null>
    }
    readonly mediaDelivery?: MediaPublicDelivery
    readonly now?: () => number
}

const pageHeaders = {
    'cache-control': 'no-store',
    'content-security-policy':
        "default-src 'none'; img-src 'self' data:; font-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    'content-type': 'text/html; charset=utf-8',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'x-robots-tag': 'noindex, nofollow, noarchive',
} as const

function fill(template: string, values: Readonly<Record<string, string>>): string {
    let result = template
    for (const [key, value] of Object.entries(values)) result = result.replaceAll(`{${key}}`, value)
    return result
}

function mediaFor(
    destination: ReviewLinkDestination,
    projectId: string,
    mediaDelivery: MediaPublicDelivery | undefined
): readonly ReviewPageMedia[] {
    if (mediaDelivery === undefined) return []
    return destination.media.map(item => ({
        url: mediaDelivery.createUrl({
            projectId,
            assetId: item.assetId,
            representationId: item.representationId,
        }),
        accessibilityText: item.accessibilityText,
        contentType: item.contentType,
        height: item.height,
        width: item.width,
    }))
}

function pageModel(input: {
    readonly view: PublicationReviewLinkView | null
    readonly locale: ReviewPageLocale
    readonly text: ReviewPageText
    readonly actionPath: string
    readonly commentMissing?: boolean
    readonly decisionFailed?: boolean
    readonly mediaDelivery?: MediaPublicDelivery
}): ReviewPageModel {
    const { view, text } = input
    const empty = {
        locale: input.locale,
        text,
        projectName: null,
        reviewerName: null,
        postTitle: null,
        destination: null,
        scheduledLabel: null,
        expiresLabel: null,
        decision: null,
        comment: null,
        commentMissing: input.commentMissing === true,
        decisionFailed: input.decisionFailed === true,
        actionPath: input.actionPath,
    }
    if (view === null) return { ...empty, state: 'notFound' }
    const projectName = view.project.projectName
    switch (view.state) {
        case 'ready': {
            const destination: ReviewPageDestination = {
                channelName: view.destination.channelName,
                platformName:
                    view.destination.platform === null
                        ? null
                        : platformLabel(view.destination.platform),
                headline: view.destination.headline,
                body: view.destination.body,
                media: mediaFor(view.destination, view.projectId, input.mediaDelivery),
            }
            return {
                ...empty,
                state: 'ready',
                projectName,
                reviewerName: view.reviewerName,
                postTitle: view.postTitle === '' ? null : view.postTitle,
                destination,
                scheduledLabel:
                    view.scheduledAt === null
                        ? null
                        : fill(text.scheduled, {
                              date: formatReviewDate(
                                  view.scheduledAt,
                                  input.locale,
                                  view.project.timeZone,
                                  true
                              ),
                          }),
                expiresLabel: fill(text.expires, {
                    date: formatReviewDate(
                        view.expiresAt,
                        input.locale,
                        view.project.timeZone,
                        false
                    ),
                }),
            }
        }
        case 'decided':
            return {
                ...empty,
                state: 'decided',
                projectName,
                reviewerName: view.reviewerName,
                decision: view.decision,
                comment: view.comment,
            }
        case 'expired':
        case 'revoked':
        case 'closed':
        case 'changed':
            return { ...empty, state: view.state, projectName }
    }
}

function htmlResponse(html: string, status = 200): Response {
    return new Response(html, { status, headers: { ...pageHeaders } })
}

export function createReviewPageRoutes(options: ReviewPageRoutesOptions) {
    const now = options.now ?? Date.now
    // The counters belong to the application that created them: two instances in
    // one process (the test harness, an embedding) must not share a window.
    const pageLimiter = new FixedWindowRateLimiter(120, 60 * 1_000)
    const decisionLimiter = new FixedWindowRateLimiter(20, 60 * 1_000)
    const localeFor = (request: Request): ReviewPageLocale =>
        reviewPageLocale(acceptLanguageTags(request.headers.get('accept-language')))

    const loadView = async (token: string): Promise<PublicationReviewLinkView | null> =>
        options.manualStore.loadPublicationReviewLinkView(token)

    async function renderToken(
        request: Request,
        token: string,
        extra: { readonly commentMissing?: boolean; readonly decisionFailed?: boolean } = {}
    ): Promise<Response> {
        const clientKey = rateLimitKey(request, 'review-page')
        if (!pageLimiter.allow(clientKey, now())) {
            const locale = localeFor(request)
            return htmlResponse(
                renderReviewPage({
                    ...pageModel({
                        view: null,
                        locale,
                        text: reviewPageText[locale],
                        actionPath: `/review/${token}`,
                    }),
                    state: 'rateLimited',
                }),
                429
            )
        }
        const locale = localeFor(request)
        const text = reviewPageText[locale]
        const view = await loadView(token)
        const model = pageModel({
            view,
            locale,
            text,
            actionPath: `/review/${token}`,
            ...extra,
            ...(options.mediaDelivery === undefined
                ? {}
                : { mediaDelivery: options.mediaDelivery }),
        })
        const status = view === null ? 404 : 200
        return htmlResponse(renderReviewPage(model), status)
    }

    /**
     * A form post from another site could force an approval nobody agreed to.
     *
     * `Sec-Fetch-Site` is the browser's own answer about the page that sent the
     * post, so it stays correct behind a proxy that moves the API to another
     * origin. When a client sends no such header, the Origin header is compared
     * directly; a request from neither is not a browser form and carries no
     * session to abuse.
     */
    function sameOrigin(request: Request): boolean {
        const site = request.headers.get('sec-fetch-site')
        if (site !== null) return site === 'same-origin' || site === 'none'
        const origin = request.headers.get('origin')
        if (origin === null) return true
        try {
            return new URL(origin).origin === new URL(request.url).origin
        } catch {
            return false
        }
    }

    return new Elysia({ name: 'postdot-review-page' })
        .get('/review/fonts/:file', { detail: { hide: true } }, async ({ params, status }) => {
            const response = await serveReviewFont(params.file.replace(/\.woff2$/u, ''))
            return response ?? status(404, 'Not Found')
        })
        .get(
            '/review/:token',
            { detail: { hide: true } },
            async ({ params, request }) => await renderToken(request, params.token)
        )
        .post('/review/:token', { detail: { hide: true } }, async ({ params, request }) => {
            if (!sameOrigin(request)) {
                return new Response('Forbidden', { status: 403 })
            }
            if (!decisionLimiter.allow(rateLimitKey(request, 'review-decision'), now())) {
                const locale = localeFor(request)
                return htmlResponse(
                    renderReviewPage({
                        ...pageModel({
                            view: null,
                            locale,
                            text: reviewPageText[locale],
                            actionPath: `/review/${params.token}`,
                        }),
                        state: 'rateLimited',
                    }),
                    429
                )
            }
            const form = new URLSearchParams(await request.text())
            const decision = form.get('decision')
            if (decision !== 'approved' && decision !== 'changes_requested') {
                return await renderToken(request, params.token, { decisionFailed: true })
            }
            const comment = form.get('comment')?.trim() ?? ''
            if (decision === 'changes_requested' && comment === '') {
                return await renderToken(request, params.token, { commentMissing: true })
            }
            const decided = await options.manualStore
                .decidePublicationReviewLink({
                    token: params.token,
                    decision,
                    comment: decision === 'changes_requested' ? comment : null,
                })
                .catch(() => null)
            if (decided === null) {
                return await renderToken(request, params.token, { decisionFailed: true })
            }
            return new Response(null, {
                status: 303,
                headers: { location: `/review/${params.token}`, ...pageHeaders },
            })
        })
}
