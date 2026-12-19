import { parseAssistantLocalTime } from './assistant-local-time'
import { weeklyDigestPostSignal, type WeeklyDigestCandidateMetric } from './weekly-digest'

/**
 * The best-time hint: the hours a channel's own published posts did best, read from the
 * engagement the providers already collected. It is a hint, never a verdict: a slot is
 * ranked only when enough posts landed in it, and the whole hint stays silent when the
 * channel has too few measured posts to say anything honest.
 */

/** Publications deeper in the past than this tell us little about now. */
export const bestTimeWindowDays = 180

/** Fewer measured posts than this and the hint says "not enough data yet". */
export const bestTimeMinimumPublications = 20

/** A weekday x hour slot needs at least this many posts before it is ranked. */
export const bestTimeMinimumSlotSample = 3

/** The most slots the hint ever names. */
export const bestTimeTopSlots = 3

const dayMs = 24 * 60 * 60 * 1000

export interface BestTimePublication {
    /** Epoch milliseconds of the instant the post went out. */
    readonly publishedAt: number
    /** The post's strongest shared engagement signal, or null when none was measured. */
    readonly engagement: number | null
}

export interface BestTimeSlot {
    /** 0 = Sunday … 6 = Saturday, in the project time zone. */
    readonly weekday: number
    /** 0 … 23, in the project time zone. */
    readonly hour: number
    /** Median engagement in the slot over the channel's median engagement. */
    readonly score: number
    /** Posts that landed in this slot. */
    readonly sampleSize: number
}

export type BestTimeResult =
    | {
          readonly status: 'ok'
          readonly slots: readonly BestTimeSlot[]
          /** Posts with a measured engagement signal inside the window. */
          readonly sampleSize: number
      }
    | {
          readonly status: 'insufficient'
          readonly sampleSize: number
      }

/**
 * The wire shape of the best-time API response: the project time zone, the
 * scoring status, the measured sample size, and the ranked slots (empty when
 * the status is insufficient). Defined here so API, MCP and CLI share one
 * portable type.
 */
export interface BestTimeResponse {
    readonly timeZone: string
    readonly status: 'ok' | 'insufficient'
    readonly sampleSize: number
    readonly slots: readonly BestTimeSlot[]
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>()

/**
 * The weekday and hour a publication landed on, read in the project time zone.
 * Exported so the matrix read pools the same civil slots the three-slot hint ranks.
 */
export function zonedWeekdayHour(
    instant: number,
    timeZone: string
): { weekday: number; hour: number } {
    let formatter = partsFormatters.get(timeZone)
    if (formatter === undefined) {
        formatter = new Intl.DateTimeFormat('en-US', {
            timeZone,
            weekday: 'short',
            hour: '2-digit',
            hourCycle: 'h23',
        })
        partsFormatters.set(timeZone, formatter)
    }
    const parts = formatter.formatToParts(instant)
    const weekdayName = parts.find(part => part.type === 'weekday')?.value ?? 'Sun'
    const hourText = parts.find(part => part.type === 'hour')?.value ?? '0'
    const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    return {
        weekday: Math.max(0, weekdayNames.indexOf(weekdayName)),
        hour: Number(hourText) % 24,
    }
}

function median(values: readonly number[]): number {
    const sorted = [...values].sort((a, b) => a - b)
    const middle = Math.floor(sorted.length / 2)
    return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!
}

/**
 * Rank the weekday x hour slots a channel's own posts did best in.
 *
 * Every post carries one engagement number: its strongest shared signal (the same
 * vocabulary the weekly digest ranks with), so a like on Bluesky and a favourite on
 * Mastodon compare on one scale. A slot's score is its median engagement over the
 * channel's median engagement: above 1 the slot did better than the channel's typical
 * post, below 1 worse. Posts the providers did not measure are left out rather than
 * counted as zero, and publication counts alone never rank a slot: habit is not response.
 */
export function scoreBestTimeSlots(
    publications: readonly BestTimePublication[],
    timeZone: string,
    now: number,
    options: {
        readonly windowDays?: number
        readonly minimumPublications?: number
        readonly minimumSlotSample?: number
        readonly topSlots?: number
    } = {}
): BestTimeResult {
    const windowDays = options.windowDays ?? bestTimeWindowDays
    const minimumPublications = options.minimumPublications ?? bestTimeMinimumPublications
    const minimumSlotSample = options.minimumSlotSample ?? bestTimeMinimumSlotSample
    const topSlots = options.topSlots ?? bestTimeTopSlots

    const from = now - windowDays * dayMs
    const measured = publications.filter(
        publication =>
            publication.publishedAt >= from &&
            publication.publishedAt <= now &&
            publication.engagement !== null &&
            Number.isFinite(publication.engagement)
    )
    if (measured.length < minimumPublications) {
        return { status: 'insufficient', sampleSize: measured.length }
    }

    const channelMedian = median(measured.map(publication => publication.engagement!))
    if (channelMedian <= 0) {
        return { status: 'insufficient', sampleSize: measured.length }
    }

    const buckets = new Map<string, { weekday: number; hour: number; values: number[] }>()
    for (const publication of measured) {
        const { weekday, hour } = zonedWeekdayHour(publication.publishedAt, timeZone)
        const key = `${weekday}:${hour}`
        const bucket = buckets.get(key) ?? { weekday, hour, values: [] }
        bucket.values.push(publication.engagement!)
        buckets.set(key, bucket)
    }

    const ranked: BestTimeSlot[] = []
    for (const bucket of buckets.values()) {
        if (bucket.values.length < minimumSlotSample) continue
        ranked.push({
            weekday: bucket.weekday,
            hour: bucket.hour,
            score: median(bucket.values) / channelMedian,
            sampleSize: bucket.values.length,
        })
    }
    ranked.sort(
        (left, right) =>
            right.score - left.score ||
            right.sampleSize - left.sampleSize ||
            left.weekday - right.weekday ||
            left.hour - right.hour
    )

    if (ranked.length === 0) {
        return { status: 'insufficient', sampleSize: measured.length }
    }
    return { status: 'ok', slots: ranked.slice(0, topSlots), sampleSize: measured.length }
}

/**
 * The strongest shared engagement signal a post reports, as one number for the hint.
 * Reach counts last, so a post with likes always outranks one the provider only
 * measured for views. Returns null when nothing was measured.
 */
export function bestTimeEngagement(metrics: readonly WeeklyDigestCandidateMetric[]): number | null {
    const signal = weeklyDigestPostSignal(metrics)
    return signal === null ? null : signal.value
}

/**
 * The next instant a weekday and hour occurs in a zone, strictly after `after`.
 * A spring-forward gap moves to the first valid minute; a fall-back repeated hour
 * takes its first occurrence. Eight local days are enough to find any weekday.
 */
export function nextBestTimeInstant(
    after: number,
    slot: { readonly weekday: number; readonly hour: number },
    timeZone: string
): number | null {
    const day = 24 * 60 * 60 * 1000
    for (let offset = 0; offset <= 8; offset++) {
        const candidate = after + offset * day
        const { weekday } = zonedWeekdayHour(candidate, timeZone)
        if (weekday !== slot.weekday) continue
        // Resolve the local civil date of the candidate, then pin the slot's hour to it.
        const dateFormatter = new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        })
        const parts = Object.fromEntries(
            dateFormatter.formatToParts(candidate).map(part => [part.type, part.value])
        )
        const two = (value: string) => value.padStart(2, '0')
        const text = `${parts.year}-${two(parts.month!)}-${two(parts.day!)} ${String(slot.hour).padStart(2, '0')}:00`
        const instant = parseAssistantLocalTime(text, timeZone)
        if (instant !== null && instant > after) return instant
    }
    return null
}
