import { parseAssistantLocalTime } from './assistant-local-time'
import { DomainInvariantError, requireNonBlank } from './invariants'

/**
 * The weekly digest: a member's own Monday summary of one project's publishing and performance,
 * delivered on the notification channels they already set up.
 *
 * The schedule is one per member, in the member's own time zone. The digest covers the seven days
 * ending at the delivery instant, and its week key is the local Monday of the week the delivery
 * lands in, so a restart, a retried plan or a second instance can never send the same week twice.
 */

/** Monday 09:00, the documented default: the start of a working week in the member's zone. */
export const weeklyDigestDefaultWeekday = 1
export const weeklyDigestDefaultHour = 9

const dayMs = 24 * 60 * 60 * 1000
const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

/** Day labels for a settings surface, shortest first, in the JavaScript weekday convention. */
export const weeklyDigestWeekdayLabels = weekdayNames

export interface WeeklyDigestSchedule {
    /** 0 = Sunday … 6 = Saturday, in the member's time zone. */
    readonly weekday: number
    /** 0 … 23, in the member's time zone. */
    readonly hour: number
    /** IANA zone name; the member's own, never the project's. */
    readonly timeZone: string
}

export function createWeeklyDigestSchedule(input: {
    readonly weekday: number
    readonly hour: number
    readonly timeZone: string
}): WeeklyDigestSchedule {
    const weekday = input.weekday
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
        throw new DomainInvariantError('invalid_input', 'digest weekday must be 0 to 6', {
            field: 'weekday',
        })
    }
    const hour = input.hour
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
        throw new DomainInvariantError('invalid_input', 'digest hour must be 0 to 23', {
            field: 'hour',
        })
    }
    const timeZone = requireNonBlank(input.timeZone, 'digest time zone')
    if (!isKnownTimeZone(timeZone)) {
        throw new DomainInvariantError('invalid_input', 'digest time zone is not a known zone', {
            field: 'timeZone',
        })
    }
    return { weekday, hour, timeZone }
}

export function isKnownTimeZone(timeZone: string): boolean {
    try {
        new Intl.DateTimeFormat('en-US', { timeZone }).format(0)
        return true
    } catch {
        return false
    }
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>()

function dateFormatter(timeZone: string): Intl.DateTimeFormat {
    let cached = dateFormatters.get(timeZone)
    if (cached === undefined) {
        cached = new Intl.DateTimeFormat('en-US', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        })
        dateFormatters.set(timeZone, cached)
    }
    return cached
}

interface LocalDate {
    readonly year: number
    readonly month: number
    readonly day: number
}

function localDate(instant: number, timeZone: string): LocalDate {
    const values = Object.fromEntries(
        dateFormatter(timeZone)
            .formatToParts(instant)
            .map(part => [part.type, part.value])
    )
    return { year: Number(values.year), month: Number(values.month), day: Number(values.day) }
}

function dateKey(date: LocalDate): string {
    const two = (value: number) => String(value).padStart(2, '0')
    return `${date.year}-${two(date.month)}-${two(date.day)}`
}

function weekdayOf(date: LocalDate): number {
    return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()
}

function addDays(date: LocalDate, days: number): LocalDate {
    const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day) + days * dayMs)
    return {
        year: shifted.getUTCFullYear(),
        month: shifted.getUTCMonth() + 1,
        day: shifted.getUTCDate(),
    }
}

/** The local calendar date of an instant in a zone, as `YYYY-MM-DD`. */
export function weeklyDigestLocalDate(instant: number, timeZone: string): string {
    return dateKey(localDate(instant, timeZone))
}

/**
 * The local Monday of the week an instant falls in, as `YYYY-MM-DD`. This is the digest's week
 * key: one digest per member, project and week, whatever weekday the member chose.
 */
export function weeklyDigestWeekStart(instant: number, timeZone: string): string {
    const date = localDate(instant, timeZone)
    return dateKey(addDays(date, -((weekdayOf(date) + 6) % 7)))
}

/**
 * The instant the schedule next fires, strictly after `after`.
 *
 * The local wall clock is resolved through the shared daylight-saving helper: a time a spring
 * change skips moves to the first valid minute, and a repeated autumn time takes its first
 * occurrence. Eight local days are enough to find any weekday.
 */
export function nextWeeklyDigestInstant(after: number, schedule: WeeklyDigestSchedule): number {
    const zone = createWeeklyDigestSchedule(schedule).timeZone
    const start = localDate(after, zone)
    for (let offset = 0; offset <= 8; offset++) {
        const date = addDays(start, offset)
        if (weekdayOf(date) !== schedule.weekday) continue
        const two = (value: number) => String(value).padStart(2, '0')
        const instant = parseAssistantLocalTime(`${dateKey(date)} ${two(schedule.hour)}:00`, zone)
        if (instant !== null && instant > after) return instant
    }
    throw new DomainInvariantError('invalid_input', 'digest schedule could not be resolved')
}

/** The seven days a digest covers: from seven days before the delivery to the delivery itself. */
export function weeklyDigestRange(instant: number): { readonly from: number; readonly to: number } {
    return { from: instant - 7 * dayMs, to: instant }
}

/** The seven days a digest announces: from its delivery to seven days later. */
export function weeklyDigestNextRange(instant: number): {
    readonly from: number
    readonly to: number
} {
    return { from: instant, to: instant + 7 * dayMs }
}

/**
 * The engagement metrics providers expose, grouped by the one thing they measure. A group is a
 * shared vocabulary, never a provider: `likeCount` (Bluesky), `like_count` (X), `likes`
 * (Instagram) and `favourites_count` (Mastodon) all read as a like, so the digest can rank posts
 * from different channels and write one word in the reader's language.
 */
export const weeklyDigestEngagementLabels = [
    'interactions',
    'likes',
    'comments',
    'shares',
    'saved',
    'clicks',
    'views',
] as const
export type WeeklyDigestEngagementLabel = (typeof weeklyDigestEngagementLabels)[number]

/**
 * The provider metric to shared engagement group table. Exported so the workspace read can
 * aggregate with the same mapping the digest and the best-time hint rank by, instead of
 * keeping a second copy of it in SQL.
 */
export const weeklyDigestMetricLabels: Readonly<Record<string, WeeklyDigestEngagementLabel>> = {
    total_interactions: 'interactions',
    totalInteractions: 'interactions',
    like_count: 'likes',
    likeCount: 'likes',
    likes: 'likes',
    favourites_count: 'likes',
    reactions: 'likes',
    reply_count: 'comments',
    replyCount: 'comments',
    replies_count: 'comments',
    comments: 'comments',
    comment_count: 'comments',
    retweet_count: 'shares',
    repostCount: 'shares',
    reblogs_count: 'shares',
    shares: 'shares',
    bookmark_count: 'saved',
    bookmarkCount: 'saved',
    saved: 'saved',
    url_link_clicks: 'clicks',
    post_clicks: 'clicks',
    impression_count: 'views',
    organic_impression_count: 'views',
    views: 'views',
    reach: 'views',
    page_views: 'views',
}

/** The shared engagement group a provider metric belongs to, or null for anything account-wide. */
export function weeklyDigestEngagementLabel(
    metricName: string
): WeeklyDigestEngagementLabel | null {
    return weeklyDigestMetricLabels[metricName] ?? null
}

export interface WeeklyDigestCandidateMetric {
    readonly metricName: string
    /** Latest measured value, or null when the provider did not report one. */
    readonly value: number | null
}

export interface WeeklyDigestCandidate {
    readonly postId: string
    readonly publicationId: string
    readonly title: string | null
    readonly channelName: string
    readonly publishedAt: number
    readonly metrics: readonly WeeklyDigestCandidateMetric[]
}

export interface WeeklyDigestTopPost {
    readonly postId: string
    readonly publicationId: string
    readonly title: string
    readonly channelName: string
    readonly label: WeeklyDigestEngagementLabel
    readonly metricName: string
    readonly value: number
}

/**
 * The strongest shared engagement signal a post reports: the first group in
 * `weeklyDigestEngagementLabels` order with a measured value. Reach counts last, so a post with
 * likes always outranks one the provider only measured for views.
 */
export function weeklyDigestPostSignal(metrics: readonly WeeklyDigestCandidateMetric[]): {
    readonly label: WeeklyDigestEngagementLabel
    readonly metricName: string
    readonly value: number
} | null {
    for (const label of weeklyDigestEngagementLabels) {
        let best: { metricName: string; value: number } | null = null
        for (const metric of metrics) {
            if (weeklyDigestEngagementLabel(metric.metricName) !== label) continue
            if (metric.value === null || !Number.isFinite(metric.value)) continue
            if (best === null || metric.value > best.value) {
                best = { metricName: metric.metricName, value: metric.value }
            }
        }
        if (best !== null) return { label, ...best }
    }
    return null
}

/**
 * The three posts that did best last week, ranked by their own strongest signal and then by value.
 * Posts are compared on the same shared vocabulary, never on a provider's own scale; a post the
 * providers did not measure is left out rather than shown as a zero.
 */
export function selectWeeklyDigestTopPosts(
    candidates: readonly WeeklyDigestCandidate[],
    limit = 3
): readonly WeeklyDigestTopPost[] {
    const scored: {
        readonly candidate: WeeklyDigestCandidate
        readonly label: WeeklyDigestEngagementLabel
        readonly metricName: string
        readonly value: number
        readonly rank: number
    }[] = []
    for (const candidate of candidates) {
        const signal = weeklyDigestPostSignal(candidate.metrics)
        if (signal === null) continue
        scored.push({
            candidate,
            ...signal,
            rank: weeklyDigestEngagementLabels.indexOf(signal.label),
        })
    }
    scored.sort(
        (left, right) =>
            left.rank - right.rank ||
            right.value - left.value ||
            right.candidate.publishedAt - left.candidate.publishedAt ||
            left.candidate.publicationId.localeCompare(right.candidate.publicationId)
    )
    return scored.slice(0, limit).map(entry => ({
        postId: entry.candidate.postId,
        publicationId: entry.candidate.publicationId,
        title: displayTitle(entry.candidate),
        channelName: entry.candidate.channelName,
        label: entry.label,
        metricName: entry.metricName,
        value: entry.value,
    }))
}

function displayTitle(candidate: WeeklyDigestCandidate): string {
    const title = candidate.title?.trim()
    return title === undefined || title.length === 0 ? candidate.channelName : title
}

export interface WeeklyDigestChannelCount {
    readonly channelId: string
    readonly channelName: string
    readonly count: number
}

export interface WeeklyDigestWaiting {
    readonly failed: number
    readonly ambiguous: number
    readonly manualDue: number
}

export interface WeeklyDigestSnapshot {
    readonly projectId: string
    readonly projectName: string
    readonly weekStart: string
    readonly week: { readonly from: number; readonly to: number }
    readonly nextWeek: { readonly from: number; readonly to: number }
    /** Posts published in the week, per channel. */
    readonly published: {
        readonly total: number
        readonly channels: readonly WeeklyDigestChannelCount[]
    }
    /** What still waits for a person: failures and publications to publish by hand. */
    readonly waiting: WeeklyDigestWaiting
    /** What the coming week already holds. */
    readonly planned: {
        /** Confirmed and scheduled, in the coming week. */
        readonly scheduled: number
        /** Dated but not confirmed yet ("À confirmer"). */
        readonly toConfirm: number
    }
    readonly topPosts: readonly WeeklyDigestTopPost[]
}

/**
 * The one line a digest carries when the week held nothing and nothing waits: an empty week is
 * said in words, never drawn as a column of zeros.
 */
export function weeklyDigestHasData(snapshot: WeeklyDigestSnapshot): boolean {
    return (
        snapshot.published.total > 0 ||
        snapshot.waiting.failed > 0 ||
        snapshot.waiting.ambiguous > 0 ||
        snapshot.waiting.manualDue > 0 ||
        snapshot.planned.scheduled > 0 ||
        snapshot.planned.toConfirm > 0 ||
        snapshot.topPosts.length > 0
    )
}

/** The one line a digest carries when its week is empty, decided on the stored shape. */
export function weeklyDigestPayloadHasData(payload: WeeklyDigestPayload): boolean {
    return (
        payload.published.total > 0 ||
        payload.waiting.failed > 0 ||
        payload.waiting.ambiguous > 0 ||
        payload.waiting.manualDue > 0 ||
        payload.planned.scheduled > 0 ||
        payload.planned.toConfirm > 0 ||
        payload.topPosts.length > 0
    )
}

/** The stored payload a pending digest delivery carries, independent of any language. */
export interface WeeklyDigestPayload {
    readonly projectId: string
    readonly projectName: string
    readonly weekStart: string
    /** The member's own zone, so the digest writes its dates in the reader's calendar. */
    readonly timeZone: string
    readonly week: { readonly from: number; readonly to: number }
    readonly nextWeek: { readonly from: number; readonly to: number }
    readonly published: {
        readonly total: number
        readonly channels: readonly WeeklyDigestChannelCount[]
    }
    readonly waiting: WeeklyDigestWaiting
    readonly planned: { readonly scheduled: number; readonly toConfirm: number }
    readonly topPosts: readonly {
        readonly title: string
        readonly channelName: string
        readonly label: WeeklyDigestEngagementLabel
        readonly value: number
    }[]
}

export function weeklyDigestPayload(
    snapshot: WeeklyDigestSnapshot,
    timeZone: string
): WeeklyDigestPayload {
    return {
        projectId: snapshot.projectId,
        projectName: snapshot.projectName,
        weekStart: snapshot.weekStart,
        timeZone,
        week: snapshot.week,
        nextWeek: snapshot.nextWeek,
        published: snapshot.published,
        waiting: snapshot.waiting,
        planned: snapshot.planned,
        topPosts: snapshot.topPosts.map(post => ({
            title: post.title,
            channelName: post.channelName,
            label: post.label,
            value: post.value,
        })),
    }
}

export function isWeeklyDigestPayload(value: unknown): value is WeeklyDigestPayload {
    if (value === null || typeof value !== 'object') return false
    const payload = value as Partial<WeeklyDigestPayload>
    return (
        typeof payload.projectId === 'string' &&
        typeof payload.projectName === 'string' &&
        typeof payload.weekStart === 'string' &&
        typeof payload.timeZone === 'string' &&
        typeof payload.week === 'object' &&
        payload.week !== null &&
        typeof payload.published === 'object' &&
        payload.published !== null &&
        typeof payload.waiting === 'object' &&
        payload.waiting !== null &&
        typeof payload.planned === 'object' &&
        payload.planned !== null &&
        Array.isArray(payload.topPosts)
    )
}

/** The stored form of a pending digest, so a restart delivers the week it planned. */
export function serializeWeeklyDigestPayload(payload: WeeklyDigestPayload): string {
    return JSON.stringify(payload)
}
