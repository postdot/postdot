import {
    parseAssistantLocalTime,
    weeklyDigestLocalDate,
    weeklyDigestWeekStart,
} from '@postdot/core'
import type { AccessStore } from '@postdot/db'
import type { ProjectShareLinkView, ShareLinkPublicationView } from '@postdot/db'
import { Elysia } from 'elysia'

import { platformLabel } from '../../providers/diagnostic-hosts'
import type { MediaPublicDelivery } from '../media/public-delivery'
import {
    weeklyDigestIntlLocale,
    weeklyDigestNumberingSystem,
} from '../notifications/catalogs/digest'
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
    type RenderedBarRow,
    type RenderedCalendar,
    type RenderedCell,
    type RenderedEntry,
    type RenderedKpi,
    type RenderedPreview,
    type RenderedReport,
    type RenderedReportSection,
    type RenderedSparkDay,
    type RenderedTopPost,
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
            readonly timeZone: string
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

type CalendarView = 'week' | 'month'

/** The window moves at most this many steps each way; beyond that the link is not a calendar. */
const offsetLimit = 432
const dayMs = 24 * 60 * 60 * 1_000

function htmlResponse(html: string, status = 200): Response {
    return new Response(html, { status, headers: { ...pageHeaders } })
}

function parseOffset(value: string | null): number {
    if (value === null) return 0
    const parsed = Number.parseInt(value, 10)
    if (!Number.isFinite(parsed)) return 0
    return Math.max(-offsetLimit, Math.min(offsetLimit, parsed))
}

function parseView(value: string | null): CalendarView {
    return value === 'month' ? 'month' : 'week'
}

/* Civil date arithmetic on `YYYY-MM-DD` keys. A civil date has the same shape in
   every zone, so plain UTC math on its parts is safe; only the mapping between
   an instant and a civil day needs the zone, and core's helpers own that. */

function keyParts(key: string): { year: number; month: number; day: number } {
    const [year, month, day] = key.split('-').map(Number)
    return { year: year!, month: month!, day: day! }
}

function keyOfParts(year: number, month: number, day: number): string {
    const two = (value: number) => String(value).padStart(2, '0')
    return `${year}-${two(month)}-${two(day)}`
}

function addDaysToKey(key: string, days: number): string {
    const { year, month, day } = keyParts(key)
    const shifted = new Date(Date.UTC(year, month - 1, day + days))
    return keyOfParts(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate())
}

/** 0 = Sunday .. 6 = Saturday, the same weekday every zone agrees on for a civil date. */
function weekdayOfKey(key: string): number {
    const { year, month, day } = keyParts(key)
    return new Date(Date.UTC(year, month - 1, day)).getUTCDay()
}

/** Monday-based index of a civil date's weekday: Monday 0 .. Sunday 6. */
function mondayIndexOfKey(key: string): number {
    return (weekdayOfKey(key) + 6) % 7
}

function monthKeyOf(key: string): string {
    return key.slice(0, 7)
}

function addMonthsToKey(key: string, months: number): string {
    const { year, month } = keyParts(`${key}-01`)
    const shifted = new Date(Date.UTC(year, month - 1 + months, 1))
    return keyOfParts(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 1).slice(0, 7)
}

function daysInMonth(monthKey: string): number {
    const { year, month } = keyParts(`${monthKey}-01`)
    return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** The instant a civil day starts in the zone, DST-safe through core's parser. */
function dayStart(key: string, zone: string): number {
    const instant = parseAssistantLocalTime(`${key} 00:00`, zone)
    if (instant === null) throw new Error(`invalid civil day ${key} in ${zone}`)
    return instant
}

interface CalendarWindow {
    readonly from: number
    readonly to: number
    /** The civil day keys the grid shows, in order. */
    readonly cells: readonly string[]
    /** The keys that belong to the named month (month view padding days sit outside). */
    readonly inMonth: readonly string[]
}

/**
 * The window a calendar view shows, aligned to civil days in the link's zone:
 * the Monday-starting week containing the anchor, or the month grid around the
 * anchor's month. The offset steps by whole weeks or whole months.
 */
function calendarWindow(
    anchor: number,
    zone: string,
    view: CalendarView,
    offset: number
): CalendarWindow {
    if (view === 'week') {
        const monday = weeklyDigestWeekStart(anchor + offset * 7 * dayMs, zone)
        const cells = Array.from({ length: 7 }, (_, index) => addDaysToKey(monday, index))
        return {
            from: dayStart(monday, zone),
            to: dayStart(addDaysToKey(monday, 7), zone),
            cells,
            inMonth: cells,
        }
    }
    const anchorKey = weeklyDigestLocalDate(anchor, zone)
    const monthKey = addMonthsToKey(monthKeyOf(anchorKey), offset)
    const firstKey = `${monthKey}-01`
    const lastKey = addDaysToKey(firstKey, daysInMonth(monthKey) - 1)
    const gridStart = addDaysToKey(firstKey, -mondayIndexOfKey(firstKey))
    const gridEnd = addDaysToKey(lastKey, 6 - mondayIndexOfKey(lastKey))
    const cells: string[] = []
    for (let key = gridStart; key <= gridEnd; key = addDaysToKey(key, 1)) cells.push(key)
    const inMonth: string[] = []
    for (let key = firstKey; key <= lastKey; key = addDaysToKey(key, 1)) inMonth.push(key)
    return {
        from: dayStart(firstKey, zone),
        to: dayStart(addDaysToKey(lastKey, 1), zone),
        cells,
        inMonth,
    }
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

    /** A short weekday-and-day label for a week column, in the reader's locale. */
    function dayColumnLabel(key: string, locale: ReviewPageLocale, zone: string): string {
        return new Intl.DateTimeFormat(weeklyDigestIntlLocale(locale), {
            weekday: 'short',
            day: 'numeric',
            numberingSystem: weeklyDigestNumberingSystem(locale),
            timeZone: zone,
        }).format(dayStart(key, zone))
    }

    /** The day number inside a month cell, in the reader's numbering system. */
    function monthCellLabel(key: string, locale: ReviewPageLocale, zone: string): string {
        return new Intl.DateTimeFormat(weeklyDigestIntlLocale(locale), {
            day: 'numeric',
            numberingSystem: weeklyDigestNumberingSystem(locale),
            timeZone: zone,
        }).format(dayStart(key, zone))
    }

    /** The month name on a cell that belongs to the neighboring month. */
    function outsideMonthLabel(key: string, locale: ReviewPageLocale, zone: string): string {
        return new Intl.DateTimeFormat(weeklyDigestIntlLocale(locale), {
            month: 'short',
            numberingSystem: weeklyDigestNumberingSystem(locale),
            timeZone: zone,
        }).format(dayStart(key, zone))
    }

    /** The month name as the month view's title. */
    function monthTitle(key: string, locale: ReviewPageLocale, zone: string): string {
        return new Intl.DateTimeFormat(weeklyDigestIntlLocale(locale), {
            month: 'long',
            year: 'numeric',
            numberingSystem: weeklyDigestNumberingSystem(locale),
            timeZone: zone,
        }).format(dayStart(`${key}-01`, zone))
    }

    function buildCalendar(
        view: Extract<ProjectShareLinkView, { state: 'calendar' }>,
        locale: ReviewPageLocale,
        text: SharePageText,
        token: string,
        offset: number,
        calendarView: CalendarView,
        window: CalendarWindow
    ): RenderedCalendar {
        const basePath = `/share/${token}`
        const zone = view.timeZone
        const spansProjects = view.projects.length > 1
        const viewHref = (step: number) =>
            `${basePath}?view=${calendarView}&offset=${offset + step}`
        const toRenderedEntry = (
            entry: (typeof view.days)[number]['entries'][number]
        ): RenderedEntry => ({
            href: `${basePath}/p/${entry.publicationId}?view=${calendarView}&offset=${offset}`,
            time:
                entry.scheduledAt === null
                    ? null
                    : formatShareTime(entry.scheduledAt, locale, zone),
            title: entryTitle(entry.title, entry.channelName),
            channel: entry.channelName,
            platform: entry.platform,
            stateLabel:
                entry.state === 'draft'
                    ? text.draftLabel
                    : entry.state === 'planned'
                      ? text.plannedLabel
                      : text.scheduledLabel,
            projectName: spansProjects ? entry.projectName : null,
        })
        // Bucket every dated entry into the page's own civil days, so each entry
        // lands in the cell its instant belongs to in the zone the page speaks.
        const entriesByDay = new Map<string, RenderedEntry[]>()
        for (const day of view.days) {
            for (const entry of day.entries) {
                if (entry.scheduledAt === null) continue
                const key = weeklyDigestLocalDate(entry.scheduledAt, zone)
                const list = entriesByDay.get(key) ?? []
                list.push(toRenderedEntry(entry))
                entriesByDay.set(key, list)
            }
        }
        const inMonth = new Set(window.inMonth)
        const cells: RenderedCell[] = window.cells.map(key => ({
            key,
            label:
                calendarView === 'week'
                    ? dayColumnLabel(key, locale, zone)
                    : monthCellLabel(key, locale, zone),
            outsideLabel:
                calendarView === 'month' && !inMonth.has(key)
                    ? outsideMonthLabel(key, locale, zone)
                    : null,
            inMonth: calendarView === 'week' ? true : inMonth.has(key),
            entries: entriesByDay.get(key) ?? [],
        }))
        const drafts =
            view.drafts.length === 0
                ? null
                : {
                      heading: text.draftsHeading,
                      entries: view.drafts.map(toRenderedEntry),
                  }
        const datedCount = [...entriesByDay.values()].reduce(
            (total, list) => total + list.length,
            0
        )
        const rangeLabel =
            calendarView === 'week'
                ? formatShareDateRange(window.from, window.to, locale, zone)
                : monthTitle(monthKeyOf(weeklyDigestLocalDate(window.from, zone)), locale, zone)
        return {
            heading: text.calendarHeading,
            rangeLabel,
            view: calendarView,
            weekHref: `${basePath}?view=week&offset=${calendarView === 'week' ? offset : 0}`,
            monthHref: `${basePath}?view=month&offset=${calendarView === 'month' ? offset : 0}`,
            weekLabel: text.weekLabel,
            monthLabel: text.monthLabel,
            previousHref: viewHref(-1),
            nextHref: viewHref(1),
            previousLabel: text.previousLabel,
            nextLabel: text.nextLabel,
            cells,
            drafts,
            empty: datedCount === 0 && view.drafts.length === 0,
            emptyLabel: text.emptyCalendar,
            expiresLabel: expiresLabel(view.expiresAt, locale, zone, text),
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
        const zone = view.timeZone
        const bestChannel = view.published.channels[0]
        const attention = view.waiting.failed + view.waiting.ambiguous + view.waiting.manualDue
        const kpis: RenderedKpi[] = [
            {
                value: formatShareNumber(view.published.total, locale),
                label: digest.publishedLabel,
                isName: false,
            },
            {
                value: formatShareNumber(view.interactions, locale),
                label: text.kpiInteractions,
                isName: false,
            },
            {
                value: bestChannel === undefined ? text.noneYet : bestChannel.channelName,
                label: text.kpiBestChannel,
                isName: true,
            },
            {
                value: formatShareNumber(attention, locale),
                label: text.waitingHeading,
                isName: false,
            },
        ]
        const bars: RenderedBarRow[] = view.published.channels.map(channel => ({
            channel: channel.channelName,
            platform: channel.platform,
            count: channel.count,
            countLabel: formatShareNumber(channel.count, locale),
        }))
        // Every civil day of the period gets a point, so the line's shape is
        // time itself: a quiet week reads flat, not compressed.
        const countByDay = new Map(view.perDay.map(day => [day.dateKey, day.count]))
        const spark: RenderedSparkDay[] = []
        const firstDayKey = weeklyDigestLocalDate(view.period.from, zone)
        const lastDayKey = weeklyDigestLocalDate(view.period.to, zone)
        for (let key = firstDayKey; key <= lastDayKey; key = addDaysToKey(key, 1)) {
            const count = countByDay.get(key) ?? 0
            spark.push({
                label: new Intl.DateTimeFormat(weeklyDigestIntlLocale(locale), {
                    day: 'numeric',
                    month: 'short',
                    numberingSystem: weeklyDigestNumberingSystem(locale),
                    timeZone: zone,
                }).format(dayStart(key, zone)),
                count,
                countLabel: formatShareNumber(count, locale),
            })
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
        const sections: RenderedReportSection[] = [
            { heading: text.waitingHeading, lines: waitingLines },
            { heading: text.upcomingHeading, lines: upcomingLines },
        ]
        const mediaDelivery = options.mediaDelivery
        const topPosts: RenderedTopPost[] = view.topPosts.map(post => {
            const media =
                mediaDelivery === undefined || post.projectId === null || post.media === null
                    ? null
                    : {
                          url: pageMediaUrl(mediaDelivery, {
                              projectId: post.projectId,
                              assetId: post.media.assetId,
                              representationId: post.media.representationId,
                          }),
                          alt: post.media.accessibilityText ?? text.attachment,
                          width: post.media.width,
                          height: post.media.height,
                      }
            return {
                title: post.title,
                href: `${basePath}/p/${post.publicationId}`,
                platform: post.platform,
                meta: `${post.channelName}${digest.labelSeparator}${formatSharePlural(post.value, digest.metrics[post.label], locale)}`,
                mediaUrl: media === null ? null : media.url,
                mediaAlt: media === null ? null : media.alt,
                mediaWidth: media === null ? null : media.width,
                mediaHeight: media === null ? null : media.height,
            }
        })
        const hasContent =
            view.published.total > 0 ||
            attention > 0 ||
            view.planned.scheduled > 0 ||
            view.planned.toConfirm > 0 ||
            view.topPosts.length > 0
        return {
            periodLabel: formatShareDateRange(view.period.from, view.period.to, locale, zone),
            kpis,
            channelsHeading: text.chartChannelsHeading,
            channelsDesc: text.chartChannelsDesc,
            channelLabel: text.channelLabel,
            bars,
            daysHeading: text.chartDaysHeading,
            daysDesc: text.chartDaysDesc,
            dayLabel: text.dayLabel,
            publicationsLabel: text.publicationsLabel,
            spark,
            sections,
            topPostsHeading: digest.bestLabel,
            topPosts,
            topPostsNoneLabel: digest.bestNone,
            empty: !hasContent,
            emptyLabel: text.shareEmpty,
            expiresLabel: expiresLabel(view.expiresAt, locale, zone, text),
        }
    }

    /**
     * A media URL for these pages stays on the page's own origin: the CSP
     * allows images from 'self' only, and the origin that serves the page is
     * the one that fronts the API (a single origin in production, the dev
     * proxy in front of it). The signature inside the path is what authorizes
     * the bytes, so dropping the delivery's absolute origin changes nothing
     * about who may load them.
     */
    function pageMediaUrl(
        delivery: MediaPublicDelivery,
        input: { projectId: string; assetId: string; representationId: string }
    ): string {
        const absolute = new URL(delivery.createUrl(input))
        return `${absolute.pathname}${absolute.search}`
    }

    function buildPreview(
        view: Extract<ShareLinkPublicationView, { state: 'ready' }>,
        locale: ReviewPageLocale,
        text: SharePageText,
        token: string,
        offset: number,
        kind: 'calendar' | 'report',
        calendarView: CalendarView
    ): RenderedPreview {
        const mediaDelivery = options.mediaDelivery
        const media =
            mediaDelivery === undefined
                ? []
                : view.media.map(item => ({
                      url: pageMediaUrl(mediaDelivery, {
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
            backHref:
                kind === 'report'
                    ? `/share/${token}`
                    : `/share/${token}?view=${calendarView}&offset=${offset}`,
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
        const calendarView = parseView(url.searchParams.get('view'))
        // The calendar window aligns to civil days in the link's zone; the
        // report's period is the link's own, computed by the store.
        const window =
            scope.kind === 'calendar'
                ? calendarWindow(now(), scope.timeZone, calendarView, offset)
                : { from: now(), to: now(), cells: [], inMonth: [] }
        const view = await options.manualStore.loadProjectShareLinkView({
            token,
            from: window.from,
            to: window.to,
        })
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
                calendar: buildCalendar(view, locale, text, token, offset, calendarView, window),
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
        const calendarView = parseView(url.searchParams.get('view'))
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
            preview: buildPreview(view, locale, text, token, offset, scope.kind, calendarView),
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
