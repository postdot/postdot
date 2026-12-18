// The zone labels below are quoted in the reader's own language.
// cspell:ignore centrale heure
import { defaultProjectTimeZone, isValidProjectTimeZone } from '@postdot/core'

import * as m from '@/paraglide/messages.js'
import { baseLocale, getLocale, locales } from '@/paraglide/runtime.js'

import {
    browserTimeZone,
    createDateTimeFormatter,
    formatDate,
    formatDateTime,
    formatInstant,
    normalizeLocaleDigits,
    usesTwelveHourClock,
    zoneLabel,
    zoneSuffix,
    type ZoneName,
} from './format'

export type DateTimeLocalError = 'invalid' | 'nonexistent' | 'ambiguous' | 'past'
export type DateTimeLocalResult = number | null | DateTimeLocalError

export interface ZonedDateTimeParts {
    readonly year: number
    readonly month: number
    readonly day: number
    readonly hour: number
    readonly minute: number
}

const minuteMilliseconds = 60_000
const searchWindowMilliseconds = 36 * 60 * minuteMilliseconds
const probeStepMilliseconds = 30 * minuteMilliseconds
const partsFormatters = new Map<string, Intl.DateTimeFormat>()

/**
 * The candidate search below probes 145 instants, so it is the single most expensive pure call on
 * the composer path: typing a character re-renders the composer and re-asks the same question.
 */
const parseCache = new Map<string, DateTimeLocalResult>()
const parseCacheLimit = 256

export function parseDateTimeLocal(value: string, timeZone = 'UTC'): DateTimeLocalResult {
    if (value === '') return null
    const cacheKey = `${timeZone}|${value}`
    const cached = parseCache.get(cacheKey)
    if (cached !== undefined) return cached
    const parsed = parseDateTimeLocalUncached(value, timeZone)
    if (parseCache.size >= parseCacheLimit) {
        const oldest = parseCache.keys().next()
        if (!oldest.done) parseCache.delete(oldest.value)
    }
    parseCache.set(cacheKey, parsed)
    return parsed
}

function parseDateTimeLocalUncached(value: string, timeZone: string): DateTimeLocalResult {
    const civil = parseCivilDateTime(value)
    if (civil === null) return 'invalid'

    try {
        const naiveTimestamp = toUtcTimestamp(civil)
        const offsets = new Set<number>()

        for (
            let probe = naiveTimestamp - searchWindowMilliseconds;
            probe <= naiveTimestamp + searchWindowMilliseconds;
            probe += probeStepMilliseconds
        ) {
            const zoned = getZonedDateTimeParts(probe, timeZone)
            const reconstructed = toUtcTimestamp(zoned)
            offsets.add((reconstructed - probe) / minuteMilliseconds)
        }

        const candidates = [...offsets]
            .map(offset => naiveTimestamp - offset * minuteMilliseconds)
            .filter(candidate => sameDateTime(getZonedDateTimeParts(candidate, timeZone), civil))
            .filter((candidate, index, values) => values.indexOf(candidate) === index)
            .sort((left, right) => left - right)

        if (candidates.length === 0) return 'nonexistent'
        if (candidates.length > 1) return 'ambiguous'
        return candidates[0] ?? 'invalid'
    } catch {
        return 'invalid'
    }
}

export function toDateTimeLocal(timestamp: number | null, timeZone = 'UTC'): string {
    if (timestamp === null) return ''

    try {
        const parts = getZonedDateTimeParts(timestamp, timeZone)
        return (
            `${parts.year}`.padStart(4, '0') +
            `-${`${parts.month}`.padStart(2, '0')}` +
            `-${`${parts.day}`.padStart(2, '0')}` +
            `T${`${parts.hour}`.padStart(2, '0')}:${`${parts.minute}`.padStart(2, '0')}`
        )
    } catch {
        return ''
    }
}

/**
 * `formatToParts` costs about 10 µs and a composer render asks for the same instants again and
 * again (the preview, the schedule row, each channel panel), so the answers are kept. The key is
 * the instant and the zone: both are inputs, nothing else changes the result in a session.
 */
const zonedPartsCache = new Map<string, ZonedDateTimeParts>()
const zonedPartsCacheLimit = 512

export function getZonedDateTimeParts(timestamp: number, timeZone: string): ZonedDateTimeParts {
    const cacheKey = `${timestamp}|${timeZone}`
    const cached = zonedPartsCache.get(cacheKey)
    if (cached !== undefined) return cached

    const parts = getPartsFormatter(timeZone).formatToParts(new Date(timestamp))
    const values = new Map(parts.map(part => [part.type, part.value]))

    const result: ZonedDateTimeParts = {
        year: parsePart(values, 'year'),
        month: parsePart(values, 'month'),
        day: parsePart(values, 'day'),
        hour: parsePart(values, 'hour'),
        minute: parsePart(values, 'minute'),
    }
    if (zonedPartsCache.size >= zonedPartsCacheLimit) {
        const oldest = zonedPartsCache.keys().next()
        if (!oldest.done) zonedPartsCache.delete(oldest.value)
    }
    zonedPartsCache.set(cacheKey, result)
    return result
}

type MessageLocale = (typeof locales)[number]

/** A catalog locale, since a caller may pass any Intl tag for the date itself. */
function catalogLocale(locale: string): MessageLocale {
    return (locales as readonly string[]).includes(locale) ? (locale as MessageLocale) : baseLocale
}

/**
 * The localized words that name a zone after a comma, in the catalog's locale.
 * A city keeps its preposition and an abbreviation drops it, so the two shapes
 * are two catalog keys: `date_time_zone_label` and its abbreviation twin. The
 * locale's own name for the zone already reads as a sentence of its own, so it
 * needs no words around it.
 */
const zoneWords: ZoneName = (label, locale) => {
    const messageLocale = catalogLocale(locale)
    if (label.kind === 'name') return label.text
    return label.kind === 'abbreviation'
        ? m.date_time_zone_abbreviation_label({ zone: label.text }, { locale: messageLocale })
        : m.date_time_zone_label({ city: label.text }, { locale: messageLocale })
}

/**
 * The reader's words for one zone, exactly as the comma form names it, for a
 * sentence that names the zone itself: `Ora dell'Europa centrale`, `heure
 * d'Europe centrale`, `Paris time`. A sentence that hands a reader an IANA id
 * (`Europe/Paris`) hands them an English place name in a technical spelling.
 */
export function projectZoneName(timeZone: string, locale: string = getLocale()): string {
    return zoneWords(zoneLabel(timeZone, locale), locale)
}

export function formatProjectDateTime(
    timestamp: number | null,
    timeZone: string,
    locale: string = getLocale(),
    unscheduledLabel = m.publication_unscheduled(),
    viewerTimeZone?: string
): string {
    if (timestamp === null || !Number.isFinite(timestamp)) return unscheduledLabel
    const date = new Date(timestamp)
    if (!Number.isFinite(date.getTime())) return unscheduledLabel
    // One formatter for every surface (ADR-103 §7): the current year goes without saying.
    return formatInstant(timestamp, { locale, timeZone, viewerTimeZone, zoneName: zoneWords })
}

/**
 * The same schedule where the zone word can sit on its own line: the date and clock
 * time, and the zone words the shared shape appends after the locale's comma. A
 * queue's date column is narrow in some languages, and a word cut inside "heure"
 * is not a truncation anyone can read (QA 0.8.0 P10).
 */
export function formatProjectDateTimeParts(
    timestamp: number | null,
    timeZone: string,
    locale: string = getLocale(),
    unscheduledLabel = m.publication_unscheduled(),
    viewerTimeZone?: string
): { readonly label: string; readonly zone: string } {
    if (timestamp === null || !Number.isFinite(timestamp)) {
        return { label: unscheduledLabel, zone: '' }
    }
    const label = formatInstant(timestamp, { locale, timeZone, viewerTimeZone })
    const withZone = formatInstant(timestamp, {
        locale,
        timeZone,
        viewerTimeZone,
        zoneName: zoneWords,
    })
    // The suffix is exactly what the shared shape added, so one rule keeps both lines.
    return { label, zone: withZone.slice(label.length).replace(/^[\s,\u060c]+/, '') }
}

/**
 * A scheduled time is read in the project's zone. When the project's UTC offset at that
 * instant differs from the viewer's, the wall time alone would silently change meaning
 * with the project zone, so it carries its zone (PUB-05) — compared by offset, not by
 * name, so two names for one offset (Asia/Kolkata and Asia/Calcutta) stay unlabelled.
 * The words come from the catalog after the locale's own comma, never from a middle dot,
 * and never twice. The viewer zone is injectable so tests never depend on the machine
 * timezone they run in.
 */
export function projectZoneSuffix(
    timeZone: string,
    viewerTimeZone?: string,
    timestamp: number = Date.now()
): string {
    return zoneSuffix(timestamp, timeZone, getLocale(), viewerTimeZone, zoneWords)
}

/**
 * An instant that belongs to the reader rather than to the project's schedule, such as
 * when a media file was added: it prints in the reader's own zone and carries no zone
 * label, because there is no second zone for it to differ from.
 */
export function formatViewerDateTime(
    timestamp: number,
    locale: string = getLocale(),
    viewerTimeZone: string = browserTimeZone()
): string {
    return formatInstant(timestamp, { locale, timeZone: viewerTimeZone })
}

export function formatProjectDate(
    timestamp: number,
    timeZone: string,
    locale: string = getLocale()
): string {
    return formatDate(timestamp, timeZone, locale)
}

export function dateTimeLocalErrorMessage(
    error: DateTimeLocalError,
    context?: {
        readonly now?: number
        readonly timeZone?: string
        readonly locale?: string
    }
): string {
    if (error === 'nonexistent') {
        return m.editor_schedule_nonexistent()
    }
    if (error === 'ambiguous') {
        return m.editor_schedule_ambiguous()
    }
    if (error === 'past') {
        const timeZone = context?.timeZone ?? 'UTC'
        // The message names the zone once in its own tail; the zone-less shape
        // keeps the two from doubling into "UTC time (UTC)".
        return m.editor_schedule_past({
            now: formatDateTime(
                context?.now ?? Date.now(),
                timeZone,
                context?.locale ?? getLocale()
            ),
            timezone: timeZone,
        })
    }
    return m.editor_schedule_invalid()
}

export function getBrowserTimeZone(): string {
    return browserTimeZone()
}

export function detectDefaultProjectTimeZone(): string {
    const detected = getBrowserTimeZone()
    return isValidProjectTimeZone(detected) ? detected : defaultProjectTimeZone
}

export function listSupportedProjectTimeZones(currentTimeZone?: string): readonly string[] {
    const zones = new Set<string>([defaultProjectTimeZone])
    try {
        for (const zone of Intl.supportedValuesOf('timeZone')) {
            if (isValidProjectTimeZone(zone)) zones.add(zone)
        }
    } catch {
        // Fall back to UTC plus the active project timezone when Intl.supportedValuesOf is unavailable.
    }
    if (currentTimeZone !== undefined && isValidProjectTimeZone(currentTimeZone)) {
        zones.add(currentTimeZone)
    }
    return [...zones].sort((left, right) => {
        if (left === defaultProjectTimeZone) return -1
        if (right === defaultProjectTimeZone) return 1
        return left.localeCompare(right)
    })
}

function getPartsFormatter(timeZone: string) {
    const cached = partsFormatters.get(timeZone)
    if (cached !== undefined) return cached

    const formatter = new Intl.DateTimeFormat('en-US', {
        calendar: 'gregory',
        day: '2-digit',
        hour: '2-digit',
        hourCycle: 'h23',
        minute: '2-digit',
        month: '2-digit',
        numberingSystem: 'latn',
        timeZone,
        year: 'numeric',
    })
    partsFormatters.set(timeZone, formatter)
    return formatter
}

function parseCivilDateTime(value: string): ZonedDateTimeParts | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
    if (match === null) return null

    const parts = {
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
        hour: Number(match[4]),
        minute: Number(match[5]),
    }
    if (!isValidCivilDateTime(parts)) return null
    return parts
}

function isValidCivilDateTime(parts: ZonedDateTimeParts) {
    return (
        parts.year >= 1 &&
        parts.year <= 9999 &&
        parts.month >= 1 &&
        parts.month <= 12 &&
        parts.day >= 1 &&
        parts.day <= daysInMonth(parts.year, parts.month) &&
        parts.hour >= 0 &&
        parts.hour <= 23 &&
        parts.minute >= 0 &&
        parts.minute <= 59
    )
}

function daysInMonth(year: number, month: number) {
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
    if (month === 2) return leapYear ? 29 : 28
    return [4, 6, 9, 11].includes(month) ? 30 : 31
}

function toUtcTimestamp(parts: ZonedDateTimeParts) {
    const date = new Date(0)
    date.setUTCFullYear(parts.year, parts.month - 1, parts.day)
    date.setUTCHours(parts.hour, parts.minute, 0, 0)
    const timestamp = date.getTime()
    if (!Number.isFinite(timestamp)) throw new Error('Date is outside the supported range')
    return timestamp
}

function sameDateTime(left: ZonedDateTimeParts, right: ZonedDateTimeParts) {
    return (
        left.year === right.year &&
        left.month === right.month &&
        left.day === right.day &&
        left.hour === right.hour &&
        left.minute === right.minute
    )
}

function parsePart(parts: Map<string, string>, name: string) {
    const value = parts.get(name)
    if (value === undefined) throw new Error(`Missing date-time part: ${name}`)
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed)) throw new Error(`Invalid date-time part: ${name}`)
    return parsed
}

export function formatCivilSchedule(value: string, locale: string): string {
    const parts = parseCivilDateTime(value)
    if (parts === null) return ''
    // Civil parts are project wall time held as UTC only so the formatter prints them
    // verbatim; the shared formatter supplies the locale's date, hour and year rules.
    return formatDateTime(toUtcTimestamp(parts), 'UTC', locale)
}

// Calendar days preserve civil time; the existing parser rejects DST gaps and overlaps.
export function moveProjectSchedule(
    timestamp: number,
    amount: number,
    unit: string,
    timeZone: string
): DateTimeLocalResult {
    if (unit === '1') return timestamp + amount * 3_600_000
    const parts = getZonedDateTimeParts(timestamp, timeZone)
    const civil = new Date(toUtcTimestamp(parts))
    civil.setUTCDate(civil.getUTCDate() + amount * (unit === '168' ? 7 : 1))
    const result = parseDateTimeLocal(toDateTimeLocal(civil.getTime(), 'UTC'), timeZone)
    return typeof result === 'number' ? result + (((timestamp % 60_000) + 60_000) % 60_000) : result
}

/**
 * A time of day in the project zone ("1:41 PM", "13:41"), optionally with the short weekday
 * ("Thu 13:41"), for lists already grouped by day such as the Queue agenda. It is the clock
 * part of the one instant shape, so it never builds its own field set.
 */
export function formatProjectTime(
    timestamp: number,
    timeZone: string,
    locale: string = getLocale(),
    {
        weekday = false,
        viewerTimeZone,
    }: { readonly weekday?: boolean; readonly viewerTimeZone?: string } = {}
): string {
    return formatInstant(timestamp, {
        locale,
        timeZone,
        parts: 'time',
        weekday,
        viewerTimeZone,
        zoneName: zoneWords,
    })
}

/**
 * The seed a reschedule dialog opens on: the selection's current time when it is
 * still in the future, otherwise the next full hour from now. A seed in the past
 * (an overdue publication, or a sub-minute future time the minute display would
 * truncate into the past) would only greet the person with a validation error.
 */
export function futureScheduleSeed(
    currentScheduledAt: number | null | undefined,
    now: number
): number {
    const fallback = Math.ceil((now + 3_600_000) / 60_000) * 60_000
    if (currentScheduledAt === null || currentScheduledAt === undefined) return fallback
    const minuteSeed = Math.floor(currentScheduledAt / 60_000) * 60_000
    return minuteSeed > now ? currentScheduledAt : fallback
}

/** Shows a canonical `HH:mm` time the way the locale writes it ("1:41 PM" or "13:41"). */
export function formatClockTime(time: string, locale: string): string {
    const match = /^(\d{2}):(\d{2})$/.exec(time)
    if (match === null || !usesTwelveHourClock(locale)) return time
    return createDateTimeFormatter(locale, {
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'UTC',
    }).format(Date.UTC(2000, 0, 1, Number(match[1]), Number(match[2])))
}

/**
 * Reads a typed time as `HH:mm`. Accepts 24-hour input everywhere ("13:41",
 * "1341") and 12-hour input with a day period ("1:41 pm", "1 PM", "12am").
 */
export function parseClockTime(text: string): string | null {
    const value = normalizeLocaleDigits(text.trim().toLowerCase()).replace(/\s+/g, ' ')
    const twelve = /^(\d{1,2})(?::?(\d{2}))? ?([ap])\.? ?m?\.?$/.exec(value)
    if (twelve !== null) {
        const hour = Number(twelve[1])
        const minute = Number(twelve[2] ?? '0')
        if (hour < 1 || hour > 12 || minute > 59) return null
        const hour24 = (hour % 12) + (twelve[3] === 'p' ? 12 : 0)
        return `${String(hour24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    }
    const twentyFour = /^(\d{1,2}):?(\d{2})$/.exec(value)
    if (twentyFour === null) return null
    const hour = Number(twentyFour[1])
    const minute = Number(twentyFour[2])
    if (hour > 23 || minute > 59) return null
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}
