import type { AccessStore } from '@postdot/db'
import type { ProjectShareLinkView, ShareLinkPublicationView } from '@postdot/db'
import { Elysia } from 'elysia'

import { platformLabel } from '../../providers/diagnostic-hosts'
import type { MediaPublicDelivery } from '../media/public-delivery'
import { FixedWindowRateLimiter, rateLimitKey } from '../rate-limit'
import {
    acceptLanguageTags,
    fill,
    formatReviewDate,
    formatShareDateRange,
    formatShareNumber,
    formatSharePlural,
    formatShareTime,
    reviewPageLocale,
    shareDigestText,
    sharePageText,
    type ReviewPageLocale,
    type SharePageText,
} from './copy'
import {
    renderSharePage,
    type RenderedCalendar,
    type RenderedEntry,
    type RenderedPreview,
    type RenderedReport,
    type SharePageModel,
} from './page'

/**
 * The public share pages: a read-only planning calendar and a branded client
 * report, opened through a token in the path.
 *
 * The token is the whole capability: no cookie, no account, nothing else to
 * guess. The pages answer with the link's own scope and nothing beyond it,
 * carry `noindex` and no referrer, and are rate limited per client so a link
 * cannot be enumerated through the same door. On every open the page rechecks
 * that the member who created the link still holds the right that created it
 * — an editor on the project, a workspace manager on the client group — so a
 * demoted member's link dies with their right instead of living until its
 * expiry date. The pages ship no JavaScript; the window moves through ordinary
 * links.
 */

export interface SharePageRoutesOptions {
    readonly manualStore: {
        loadProjectShareLinkScope: (token: string) => Promise<{
            readonly kind: 'calendar' | 'report'
            readonly projectId: string | null
            readonly workspaceId: string | null
            readonly createdByUserId: string
            readonly state: 'active' | 'revoked' | 'expired'
        } | null>
        loadProjectShareLinkView: (input: {
            readonly token: string
            readonly from: number
            readonly to: number
        }) => Promise<ProjectShareLinkView | null>
        loadProjectShareLinkPublicationView: (input: {
            readonly token: string
            readonly publicationId: string
        }) => Promise<ShareLinkPublicationView | null>
    }
    readonly access: Pick<AccessStore, 'canAccessProject' | 'canManageWorkspace'>
    readonly mediaDelivery?: MediaPublicDelivery
    readonly now?: () => number
}

const pageHeaders = {
    'cache-control': 'no-store',
    'content-security-policy':
        "default-src 'none'; img-src 'self' data:; font-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    'content-type': 'text/html; charset=utf-8',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'x-robots-tag': 'noindex, nofollow, noarchive',
} as const

const windowDays = 30
const windowMs = windowDays * 24 * 60 * 60 * 1_000
/** The window moves at most three years each way; beyond that the link is not a calendar. */
const offsetLimit = 36

function htmlResponse(html: string, status = 200): Response {
    return new Response(html, { status, headers: { ...pageHeaders } })
}

function parseOffset(value: string | null): number {
    if (value === null) return 0
    const parsed = Number.parseInt(value, 10)
    if (!Number.isFinite(parsed)) return 0
    return Math.max(-offsetLimit * 12, Math.min(offsetLimit * 12, parsed))
}

export function createSharePageRoutes(options: SharePageRoutesOptions) {
    const now = options.now ?? Date.now
    // The counters belong to the application that created them: two instances in
    // one process (the test harness, an embedding) must not share a window.
    const pageLimiter = new FixedWindowRateLimiter(120, 60 * 1_000)
    const localeFor = (request: Request): ReviewPageLocale =>
        reviewPageLocale(acceptLanguageTags(request.headers.get('accept-language')))

    /**
     * The creator's right, rechecked on every open. A project link needs an
     * editor on the project; a client-group link needs a workspace manager.
     * When the right is gone the page answers as if the link were turned off,
     * without loading any content first.
     */
    async function creatorRightHolds(scope: {
        readonly projectId: string | null
        readonly workspaceId: string | null
        readonly createdByUserId: string
    }): Promise<boolean> {
        if (scope.projectId !== null) {
            return await options.access.canAccessProject(
                scope.projectId,
                scope.createdByUserId,
                'editor'
            )
        }
        if (scope.workspaceId === null) return false
        return await options.access.canManageWorkspace(scope.workspaceId, scope.createdByUserId)
    }

    function noticeModel(
        state: 'revoked' | 'expired' | 'notFound' | 'rateLimited',
        locale: ReviewPageLocale,
        identity: {
            readonly title: string
            readonly subtitle: string | null
            readonly color: number | null
        } | null
    ): SharePageModel {
        const text = sharePageText[locale]
        const title = identity === null ? text.notFound : identity.title
        return {
            state,
            locale,
            text,
            identity,
            documentTitle: fill(text.documentTitleCalendar, { title }),
        }
    }

    function expiresLabel(
        expiresAt: number | null,
        locale: ReviewPageLocale,
        timeZone: string,
        text: SharePageText
    ): string | null {
        if (expiresAt === null) return text.neverExpires
        return fill(text.expiresLabel, {
            date: formatReviewDate(expiresAt, locale, timeZone, false),
        })
    }

    function entryTitle(title: string | null, channelName: string): string {
        const trimmed = title?.trim()
        return trimmed === undefined || trimmed === '' ? channelName : trimmed
    }

    function buildCalendar(
        view: Extract<ProjectShareLinkView, { state: 'calendar' }>,
        locale: ReviewPageLocale,
        text: SharePageText,
        token: string,
        offset: number
    ): RenderedCalendar {
        const basePath = `/share/${token}`
        const spansProjects = view.projects.length > 1
        const toRenderedEntry = (
            entry: (typeof view.days)[number]['entries'][number]
        ): RenderedEntry => ({
            href: `${basePath}/p/${entry.publicationId}?offset=${offset}`,
            time:
                entry.scheduledAt === null
                    ? null
                    : formatShareTime(entry.scheduledAt, locale, entry.timeZone),
            title: entryTitle(entry.title, entry.channelName),
            channel: entry.channelName,
            stateLabel:
                entry.state === 'draft'
                    ? text.draftLabel
                    : entry.state === 'planned'
                      ? text.plannedLabel
                      : text.scheduledLabel,
        })
        interface MutableSection {
            projectName: string | null
            days: { label: string; entries: RenderedEntry[] }[]
        }
        const sections = new Map<string | null, MutableSection>()
        for (const day of view.days) {
            const key = spansProjects ? day.projectId : null
            const section = sections.get(key) ?? {
                projectName: spansProjects ? day.projectName : null,
                days: [],
            }
            section.days.push({
                label: formatReviewDate(day.instant, locale, day.timeZone, false),
                entries: day.entries.map(toRenderedEntry),
            })
            sections.set(key, section)
        }
        const drafts =
            view.drafts.length === 0
                ? null
                : {
                      heading: text.draftsHeading,
                      entries: view.drafts.map(toRenderedEntry),
                  }
        return {
            heading: text.calendarHeading,
            rangeLabel: formatShareDateRange(
                view.window.from,
                view.window.to,
                locale,
                view.timeZone
            ),
            earlierHref: `${basePath}?offset=${offset - 1}`,
            laterHref: `${basePath}?offset=${offset + 1}`,
            earlierLabel: text.earlier,
            laterLabel: text.later,
            sections: [...sections.values()],
            drafts,
            empty: view.days.length === 0 && view.drafts.length === 0,
            emptyLabel: text.emptyCalendar,
            expiresLabel: expiresLabel(view.expiresAt, locale, view.timeZone, text),
        }
    }

    function buildReport(
        view: Extract<ProjectShareLinkView, { state: 'report' }>,
        locale: ReviewPageLocale,
        text: SharePageText,
        token: string
    ): RenderedReport {
        const digest = shareDigestText(locale)
        const basePath = `/share/${token}`
        const publishedLines: string[] = []
        if (view.published.total > 0) {
            publishedLines.push(
                formatSharePlural(view.published.total, digest.publishedTotal, locale)
            )
            for (const channel of view.published.channels) {
                publishedLines.push(
                    fill(digest.publishedChannel, {
                        channel: channel.channelName,
                        count: formatShareNumber(channel.count, locale),
                    })
                )
            }
        }
        const waitingLines: string[] = []
        if (view.waiting.failed > 0) {
            waitingLines.push(formatSharePlural(view.waiting.failed, digest.waitingFailed, locale))
        }
        if (view.waiting.ambiguous > 0) {
            waitingLines.push(
                formatSharePlural(view.waiting.ambiguous, digest.waitingAmbiguous, locale)
            )
        }
        if (view.waiting.manualDue > 0) {
            waitingLines.push(
                formatSharePlural(view.waiting.manualDue, digest.waitingManual, locale)
            )
        }
        if (waitingLines.length === 0) waitingLines.push(digest.waitingNone)
        const upcomingLines: string[] = []
        if (view.planned.scheduled > 0) {
            upcomingLines.push(
                formatSharePlural(view.planned.scheduled, digest.nextScheduled, locale)
            )
        }
        if (view.planned.toConfirm > 0) {
            upcomingLines.push(
                formatSharePlural(view.planned.toConfirm, digest.nextToConfirm, locale)
            )
        }
        if (upcomingLines.length === 0) upcomingLines.push(digest.nextNone)
        const hasContent =
            view.published.total > 0 ||
            view.waiting.failed > 0 ||
            view.waiting.ambiguous > 0 ||
            view.waiting.manualDue > 0 ||
            view.planned.scheduled > 0 ||
            view.planned.toConfirm > 0 ||
            view.topPosts.length > 0
        return {
            periodLabel: formatShareDateRange(
                view.period.from,
                view.period.to,
                locale,
                view.timeZone
            ),
            sections: [
                ...(publishedLines.length === 0
                    ? []
                    : [{ heading: digest.publishedLabel, lines: publishedLines }]),
                { heading: text.waitingHeading, lines: waitingLines },
                { heading: text.upcomingHeading, lines: upcomingLines },
            ],
            topPostsHeading: digest.bestLabel,
            topPosts: view.topPosts.map(post => ({
                title: post.title,
                href: `${basePath}/p/${post.publicationId}`,
                channel: post.channelName,
                metric: formatSharePlural(post.value, digest.metrics[post.label], locale),
            })),
            topPostsNoneLabel: digest.bestNone,
            empty: !hasContent,
            emptyLabel: text.shareEmpty,
            expiresLabel: expiresLabel(view.expiresAt, locale, view.timeZone, text),
        }
    }

    function buildPreview(
        view: Extract<ShareLinkPublicationView, { state: 'ready' }>,
        locale: ReviewPageLocale,
        text: SharePageText,
        token: string,
        offset: number,
        kind: 'calendar' | 'report'
    ): RenderedPreview {
        const mediaDelivery = options.mediaDelivery
        const media =
            mediaDelivery === undefined
                ? []
                : view.media.map(item => ({
                      url: mediaDelivery.createUrl({
                          projectId: view.projectId,
                          assetId: item.assetId,
                          representationId: item.representationId,
                      }),
                      alt: item.accessibilityText ?? text.attachment,
                      width: item.width,
                      height: item.height,
                  }))
        const whenLabel =
            view.scheduledAt === null
                ? null
                : view.publicationState === 'published'
                  ? fill(text.previewPublished, {
                        date: formatReviewDate(view.scheduledAt, locale, view.timeZone, true),
                    })
                  : view.publicationState === 'planned'
                    ? fill(text.previewPlanned, {
                          date: formatReviewDate(view.scheduledAt, locale, view.timeZone, true),
                      })
                    : fill(text.previewScheduled, {
                          date: formatReviewDate(view.scheduledAt, locale, view.timeZone, true),
                      })
        return {
            backHref: kind === 'report' ? `/share/${token}` : `/share/${token}?offset=${offset}`,
            backLabel: kind === 'report' ? text.backToReport : text.backToCalendar,
            channelName: view.channelName,
            platformName: view.platform === null ? null : platformLabel(view.platform),
            headline: view.headline,
            postTitle: view.postTitle === '' ? null : view.postTitle,
            body: view.body,
            media,
            whenLabel,
            projectName: view.projectName,
        }
    }

    async function renderToken(request: Request, token: string, url: URL): Promise<Response> {
        const clientKey = rateLimitKey(request, 'share-page')
        const locale = localeFor(request)
        const text = sharePageText[locale]
        if (!pageLimiter.allow(clientKey, now())) {
            return htmlResponse(renderSharePage(noticeModel('rateLimited', locale, null)), 429)
        }
        const scope = await options.manualStore.loadProjectShareLinkScope(token)
        if (scope === null) {
            return htmlResponse(renderSharePage(noticeModel('notFound', locale, null)), 404)
        }
        if (scope.state !== 'active') {
            return htmlResponse(
                renderSharePage(
                    noticeModel(scope.state === 'revoked' ? 'revoked' : 'expired', locale, null)
                )
            )
        }
        if (!(await creatorRightHolds(scope))) {
            return htmlResponse(renderSharePage(noticeModel('revoked', locale, null)))
        }
        const offset = parseOffset(url.searchParams.get('offset'))
        const from = now() + offset * windowMs
        const to = from + windowMs
        const view = await options.manualStore.loadProjectShareLinkView({ token, from, to })
        if (view === null) {
            return htmlResponse(renderSharePage(noticeModel('notFound', locale, null)), 404)
        }
        if (view.state === 'revoked' || view.state === 'expired') {
            return htmlResponse(renderSharePage(noticeModel(view.state, locale, view.identity)))
        }
        if (view.state === 'calendar') {
            const model: SharePageModel = {
                state: 'calendar',
                locale,
                text,
                identity: view.identity,
                documentTitle: fill(text.documentTitleCalendar, { title: view.identity.title }),
                calendar: buildCalendar(view, locale, text, token, offset),
            }
            return htmlResponse(renderSharePage(model))
        }
        const model: SharePageModel = {
            state: 'report',
            locale,
            text,
            identity: view.identity,
            documentTitle: fill(text.documentTitleReport, { title: view.identity.title }),
            report: buildReport(view, locale, text, token),
        }
        return htmlResponse(renderSharePage(model))
    }

    async function renderPublication(
        request: Request,
        token: string,
        publicationId: string,
        url: URL
    ): Promise<Response> {
        const clientKey = rateLimitKey(request, 'share-page')
        const locale = localeFor(request)
        const text = sharePageText[locale]
        if (!pageLimiter.allow(clientKey, now())) {
            return htmlResponse(renderSharePage(noticeModel('rateLimited', locale, null)), 429)
        }
        const scope = await options.manualStore.loadProjectShareLinkScope(token)
        if (scope === null) {
            return htmlResponse(renderSharePage(noticeModel('notFound', locale, null)), 404)
        }
        if (scope.state !== 'active') {
            return htmlResponse(
                renderSharePage(
                    noticeModel(scope.state === 'revoked' ? 'revoked' : 'expired', locale, null)
                )
            )
        }
        if (!(await creatorRightHolds(scope))) {
            return htmlResponse(renderSharePage(noticeModel('revoked', locale, null)))
        }
        const offset = parseOffset(url.searchParams.get('offset'))
        const view = await options.manualStore.loadProjectShareLinkPublicationView({
            token,
            publicationId,
        })
        if (view === null) {
            return htmlResponse(renderSharePage(noticeModel('notFound', locale, null)), 404)
        }
        if (view.state !== 'ready') {
            return htmlResponse(
                renderSharePage(
                    noticeModel(
                        view.state === 'notFound' ? 'notFound' : view.state,
                        locale,
                        view.identity
                    )
                ),
                view.state === 'notFound' ? 404 : 200
            )
        }
        const model: SharePageModel = {
            state: 'preview',
            locale,
            text,
            identity: view.identity,
            documentTitle: fill(text.documentTitlePreview, { title: view.identity.title }),
            preview: buildPreview(view, locale, text, token, offset, scope.kind),
        }
        return htmlResponse(renderSharePage(model))
    }

    return new Elysia({ name: 'postdot-share-page' })
        .get('/share/:token', { detail: { hide: true } }, async ({ params, request }) => {
            return await renderToken(request, params.token, new URL(request.url))
        })
        .get(
            '/share/:token/p/:publicationId',
            { detail: { hide: true } },
            async ({ params, request }) => {
                const url = new URL(request.url)
                return await renderPublication(request, params.token, params.publicationId, url)
            }
        )
}
