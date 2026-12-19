/**
 * Column mapping and preset detection for CSV post imports.
 *
 * A person arriving from another scheduling tool holds a CSV whose columns
 * carry the source tool's names. This module detects what each column holds,
 * maps it to Postdot's import fields, and rewrites the rows into the canonical
 * shape `validateCsvImport` already reads. Presets encode the documented
 * export layout of a known tool so the mapping arrives pre-filled.
 */

import { DomainInvariantError } from './invariants'
import { requireProjectTimeZone } from './time-zone'

export const csvImportTargetFields = [
    'text',
    'scheduledAt',
    'title',
    'channels',
    'mediaUrl',
    'link',
    'tags',
] as const

export type CsvImportTargetField = (typeof csvImportTargetFields)[number]

/** Fields the existing `validateCsvImport` reads directly. */
export const canonicalCsvImportFields = ['text', 'channels', 'scheduled_at', 'title'] as const

export interface CsvColumnMapping {
    readonly text: string | null
    readonly scheduledAt: string | null
    readonly title: string | null
    readonly channels: string | null
    readonly mediaUrl: string | null
    readonly link: string | null
    readonly tags: string | null
}

export const emptyCsvColumnMapping: CsvColumnMapping = {
    text: null,
    scheduledAt: null,
    title: null,
    channels: null,
    mediaUrl: null,
    link: null,
    tags: null,
}

export const csvDateFormats = ['iso', 'us', 'eu'] as const
export type CsvDateFormat = (typeof csvDateFormats)[number]

export interface CsvDateFormatDetection {
    readonly format: CsvDateFormat
    readonly ambiguous: boolean
}

export type CsvImportMappingErrorCode =
    | 'duplicate_header'
    | 'mapping_conflict'
    | 'ambiguous_date_format'
    | 'invalid_date'
    | 'nonexistent_local_time'
    | 'ambiguous_local_time'

/**
 * Explicit rejection from CSV mapping. `mapCsvRecords` throws this instead of
 * rewriting a bad source row into a draft: a nonempty cell that cannot be
 * read as the chosen date format, an ambiguous slashed or dashed date with no
 * supplied format, duplicate source headers, or a naive time that falls in a
 * DST gap or fold for the supplied `timeZone`. Callers at the HTTP boundary
 * turn it into a 400 with the message verbatim.
 */
export class CsvImportMappingError extends Error {
    readonly code: CsvImportMappingErrorCode
    /** CSV row number (the header is row 1), or null for file-level failures. */
    readonly rowNumber: number | null

    constructor(
        code: CsvImportMappingErrorCode,
        message: string,
        rowNumber: number | null = null
    ) {
        super(message)
        this.name = 'CsvImportMappingError'
        this.code = code
        this.rowNumber = rowNumber
    }
}

export interface ParseCsvDateCellOptions {
    /**
     * IANA time zone used to read naive source times: cells without an offset
     * (and date-only cells combined with a separate time column). Omit to
     * read naive times as UTC, matching the canonical importer. A cell with
     * an explicit offset (Z or ±HH:MM / ±HHMM) always keeps that offset.
     */
    readonly timeZone?: string
}

export interface CsvImportPreset {
    readonly id: string
    readonly label: string
    readonly verified: boolean
    readonly mapping: CsvColumnMapping
    readonly dateFormat: CsvDateFormat
    readonly dateTimeSeparator: 'space' | 'T'
    readonly hasSeparateTimeColumn: boolean
    readonly timeColumn: string | null
    readonly channelMode: 'column' | 'network-flags' | 'default'
    readonly networkFlagColumns: readonly string[]
}

/**
 * Header names that strongly suggest a target field. Matching is
 * case-insensitive and ignores surrounding whitespace, underscores and hyphens.
 */
const headerHints: Readonly<Record<CsvImportTargetField, readonly string[]>> = {
    text: ['text', 'message', 'body', 'content', 'caption', 'post', 'posttext', 'post_text'],
    scheduledAt: [
        'scheduled_at',
        'scheduledat',
        'schedule',
        'scheduled',
        'date',
        'datetime',
        'date_time',
        'publish_date',
        'publishdate',
        'publish_at',
        'publishat',
        'due',
        'dueat',
        'send_at',
        'sendat',
    ],
    title: ['title', 'name', 'label', 'internaltitle'],
    channels: [
        'channels',
        'channel',
        'accounts',
        'account',
        'profiles',
        'profile',
        'networks',
        'network',
        'social_accounts',
        'socialaccounts',
    ],
    mediaUrl: [
        'media',
        'media_url',
        'mediaurl',
        'image',
        'image_url',
        'imageurl',
        'picture',
        'picture_url',
        'pictureurl',
        'photo',
        'photo_url',
        'photourl',
        'video',
        'video_url',
        'videourl',
        'attachment',
        'attachment_url',
        'attachmenturl',
        'mediaurl1',
        'image1',
        'picture1',
        'picture_url_1',
    ],
    link: ['link', 'url', 'link_url', 'linkurl', 'post_link', 'postlink', 'permalink'],
    tags: ['tags', 'tag', 'labels', 'label', 'categories', 'category'],
}

function normalizeHeader(value: string): string {
    return value
        .replace(/^\uFEFF/, '')
        .trim()
        .toLowerCase()
        .replace(/[\s\-_]+/g, '')
}

function headerMatchesField(header: string, field: CsvImportTargetField): boolean {
    const normalized = normalizeHeader(header)
    return headerHints[field].some(hint => normalizeHeader(hint) === normalized)
}

/**
 * Returns the headers that repeat an earlier header, compared the way column
 * lookup compares them: trimmed, lower-cased, with spaces, hyphens and
 * underscores removed (so `Date`, `date` and `DATE` collide, as do
 * `Picture Url 1` and `picture_url_1`). Empty header names are ignored
 * because they name no column. Duplicates are returned as written in the
 * file, in file order, one entry per repeated occurrence.
 */
export function findDuplicateCsvHeaders(headers: readonly string[]): string[] {
    const seen = new Set<string>()
    const duplicates: string[] = []
    for (const header of headers) {
        const normalized = normalizeHeader(header)
        if (normalized === '') continue
        if (seen.has(normalized)) duplicates.push(header.trim())
        else seen.add(normalized)
    }
    return duplicates
}

function assertNoDuplicateCsvHeaders(headers: readonly string[]): void {
    const duplicates = findDuplicateCsvHeaders(headers)
    if (duplicates.length > 0) {
        throw new CsvImportMappingError(
            'duplicate_header',
            `The CSV repeats the ${duplicates.map(name => `"${name}"`).join(', ')} column header more than once. Remove the duplicate column or rename it before importing.`
        )
    }
}

/**
 * Detects which target field each header most likely holds. Returns a mapping
 * keyed by target field with the source header name, or null when no header
 * matches. A header is assigned to at most one field: the first field whose
 * hints match, in `csvImportTargetFields` order.
 */
export function detectColumnMapping(headers: readonly string[]): CsvColumnMapping {
    const mapping: Record<CsvImportTargetField, string | null> = {
        text: null,
        scheduledAt: null,
        title: null,
        channels: null,
        mediaUrl: null,
        link: null,
        tags: null,
    }
    const claimed = new Set<number>()

    for (const field of csvImportTargetFields) {
        for (let index = 0; index < headers.length; index++) {
            if (claimed.has(index)) continue
            if (headerMatchesField(headers[index]!, field)) {
                mapping[field] = headers[index]!
                claimed.add(index)
                break
            }
        }
    }

    return mapping
}

const isoDatePattern = /^\d{4}-\d{2}-\d{2}/
const euDatePattern = /^\d{1,2}\.\d{1,2}\.\d{4}/

/**
 * Detects the date format from sample cell values. Returns the format and
 * whether the samples are ambiguous between US and EU ordering (for example
 * 03/04/2026 could be March 4 or April 3). Pass every nonempty cell in the
 * column, not a prefix: a row past the sampled prefix can force the format
 * (25/03/2026 forces EU) or contradict it. When `ambiguous` is true the
 * returned format is only a suggestion; the caller must have the person
 * choose a format before mapping (`mapCsvRecords` without a supplied
 * `dateFormat` throws instead of guessing).
 */
export function detectDateFormat(samples: readonly string[]): CsvDateFormatDetection {
    let sawIso = false
    let sawSlashed = false
    let sawDotted = false
    let sawDashed = false
    let slashForcesUs = false
    let slashForcesEu = false
    let slashAmbiguous = false
    let dashedForcesUs = false
    let dashedForcesEu = false
    let dashedAmbiguous = false

    for (const sample of samples) {
        const trimmed = sample.trim()
        if (trimmed === '') continue
        if (isoDatePattern.test(trimmed)) {
            sawIso = true
            continue
        }
        const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(trimmed)
        if (slashMatch) {
            sawSlashed = true
            const first = Number(slashMatch[1])
            const second = Number(slashMatch[2])
            if (first > 12) slashForcesEu = true
            else if (second > 12) slashForcesUs = true
            else if (first !== second) slashAmbiguous = true
            continue
        }
        if (euDatePattern.test(trimmed)) {
            sawDotted = true
            continue
        }
        const dashedMatch = /^(\d{1,2})-(\d{1,2})-(\d{4})/.exec(trimmed)
        if (dashedMatch) {
            sawDashed = true
            const first = Number(dashedMatch[1])
            const second = Number(dashedMatch[2])
            if (first > 12) dashedForcesEu = true
            else if (second > 12) dashedForcesUs = true
            else if (first !== second) dashedAmbiguous = true
        }
    }

    if (sawIso && !sawSlashed && !sawDotted && !sawDashed) {
        return { format: 'iso', ambiguous: false }
    }
    if (sawDotted) return { format: 'eu', ambiguous: false }
    if (sawDashed && !sawSlashed) {
        if (dashedForcesEu && !dashedForcesUs) return { format: 'eu', ambiguous: false }
        if (dashedForcesUs && !dashedForcesEu) return { format: 'us', ambiguous: false }
        if (dashedForcesEu && dashedForcesUs) return { format: 'eu', ambiguous: true }
        return { format: 'eu', ambiguous: dashedAmbiguous }
    }
    if (sawSlashed) {
        if (slashForcesEu && !slashForcesUs) return { format: 'eu', ambiguous: false }
        if (slashForcesUs && !slashForcesEu) return { format: 'us', ambiguous: false }
        if (slashForcesEu && slashForcesUs) return { format: 'us', ambiguous: true }
        return { format: 'us', ambiguous: slashAmbiguous }
    }
    return { format: 'iso', ambiguous: false }
}

interface CivilDateTime {
    readonly year: number
    readonly month: number
    readonly day: number
    readonly hour: number
    readonly minute: number
    readonly second: number
    readonly millisecond: number
}

type DateCellParseResult =
    | { readonly ok: true; readonly iso: string }
    | {
          readonly ok: false
          readonly reason: 'invalid' | 'nonexistent_local_time' | 'ambiguous_local_time'
          readonly detail: string
      }

const dateTimeTailPattern = String.raw`(?:[\sTt]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?(?:\s*(Z|z|[+-]\d{2}:?\d{2}))?$`
const isoDateTimePattern = new RegExp(String.raw`^(\d{4})-(\d{2})-(\d{2})` + dateTimeTailPattern)
const slashedDateTimePattern = new RegExp(
    String.raw`^(\d{1,2})\/(\d{1,2})\/(\d{4})` + dateTimeTailPattern
)
const dashedDateTimePattern = new RegExp(
    String.raw`^(\d{1,2})-(\d{1,2})-(\d{4})` + dateTimeTailPattern
)
const dottedDateTimePattern = new RegExp(
    String.raw`^(\d{1,2})\.(\d{1,2})\.(\d{4})` + dateTimeTailPattern
)
const separateTimePattern = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/

function dateFormatExpectation(format: CsvDateFormat): {
    readonly label: string
    readonly expected: string
} {
    switch (format) {
        case 'iso':
            return {
                label: 'ISO 8601',
                expected:
                    'YYYY-MM-DD with an optional time, for example 2026-02-25 09:30 or 2026-02-25T09:30:00Z',
            }
        case 'us':
            return {
                label: 'US (MM/DD/YYYY)',
                expected:
                    'MM/DD/YYYY or MM-DD-YYYY with an optional time, for example 02/25/2026 09:30',
            }
        case 'eu':
            return {
                label: 'European (DD/MM/YYYY)',
                expected:
                    'DD/MM/YYYY, DD.MM.YYYY or DD-MM-YYYY with an optional time, for example 25/02/2026 09:30',
            }
    }
}

function parseOffsetMinutes(offset: string): number | null {
    if (offset === 'Z' || offset === 'z') return 0
    const match = /^([+-])(\d{2}):?(\d{2})$/.exec(offset)
    if (!match) return null
    const hour = Number(match[2])
    const minute = Number(match[3])
    if (hour > 23 || minute > 59) return null
    const total = hour * 60 + minute
    return match[1] === '-' ? -total : total
}

function formatOffsetMinutes(totalMinutes: number): string {
    if (totalMinutes === 0) return 'Z'
    const sign = totalMinutes < 0 ? '-' : '+'
    const absolute = Math.abs(totalMinutes)
    return `${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`
}

function formatUtcIso(epochMs: number): string {
    return new Date(epochMs).toISOString().replace(/\.000Z$/, 'Z')
}

function parseSeparateTime(value: string): Omit<CivilDateTime, 'year' | 'month' | 'day'> | null {
    const match = separateTimePattern.exec(value)
    if (!match) return null
    const hour = Number(match[1])
    const minute = Number(match[2])
    const second = match[3] === undefined ? 0 : Number(match[3])
    if (hour > 23 || minute > 59 || second > 59) return null
    return {
        hour,
        minute,
        second,
        millisecond: match[4] === undefined ? 0 : Number(match[4].padEnd(3, '0')),
    }
}

/**
 * Parses a date/time cell according to a known format. Returns a normalized
 * ISO 8601 string suitable for `parseImportTimestamp`, or null when the value
 * is empty, does not match the format, is not a real calendar date or time,
 * or names a naive local time that does not exist or occurs twice in the
 * given `timeZone` (see `ParseCsvDateCellOptions`). An explicit offset in the
 * cell (Z, ±HH:MM or ±HHMM) is honored and wins over `timeZone`. Throws
 * `DomainInvariantError` when `timeZone` is not a valid IANA identifier.
 * `mapCsvRecords` uses the detailed failures behind this wrapper to reject
 * rows with a specific message instead of silently dropping the time.
 */
export function parseDateCell(
    value: string,
    format: CsvDateFormat,
    timeValue?: string,
    options: ParseCsvDateCellOptions = {}
): string | null {
    const trimmed = value.trim()
    if (trimmed === '') return null
    const timeZone = requireProjectTimeZone(options.timeZone)
    const result = parseDateCellDetailed(trimmed, format, timeValue ?? '', timeZone)
    return result.ok ? result.iso : null
}

function parseDateCellDetailed(
    trimmed: string,
    format: CsvDateFormat,
    timeValue: string,
    timeZone: string
): DateCellParseResult {
    const expectation = dateFormatExpectation(format)
    let match: RegExpExecArray | null = null
    if (format === 'iso') {
        match = isoDateTimePattern.exec(trimmed)
    } else if (format === 'us') {
        match = slashedDateTimePattern.exec(trimmed) ?? dashedDateTimePattern.exec(trimmed)
    } else {
        match =
            slashedDateTimePattern.exec(trimmed) ??
            dashedDateTimePattern.exec(trimmed) ??
            dottedDateTimePattern.exec(trimmed)
    }
    if (!match) {
        return { ok: false, reason: 'invalid', detail: `expected ${expectation.expected}` }
    }

    let year: number
    let month: number
    let day: number
    if (format === 'iso') {
        year = Number(match[1])
        month = Number(match[2])
        day = Number(match[3])
    } else if (format === 'us') {
        month = Number(match[1])
        day = Number(match[2])
        year = Number(match[3])
    } else {
        day = Number(match[1])
        month = Number(match[2])
        year = Number(match[3])
    }

    const offsetText = match[8]
    const hasInlineTime = match[4] !== undefined
    if (offsetText !== undefined && !hasInlineTime) {
        return { ok: false, reason: 'invalid', detail: 'an offset needs a time of day' }
    }

    let hour = hasInlineTime ? Number(match[4]) : 0
    let minute = hasInlineTime ? Number(match[5]) : 0
    let second = match[6] === undefined ? 0 : Number(match[6])
    let millisecond = match[7] === undefined ? 0 : Number(match[7].padEnd(3, '0'))
    if (hour > 23 || minute > 59 || second > 59) {
        return {
            ok: false,
            reason: 'invalid',
            detail: `time ${pad(hour)}:${pad(minute)}:${pad(second)} is out of range`,
        }
    }

    const separateTrimmed = timeValue.trim()
    if (separateTrimmed !== '') {
        const separate = parseSeparateTime(separateTrimmed)
        if (separate === null) {
            return {
                ok: false,
                reason: 'invalid',
                detail: `the time column value "${separateTrimmed}" is not a valid time`,
            }
        }
        if (hasInlineTime) {
            if (
                separate.hour !== hour ||
                separate.minute !== minute ||
                separate.second !== second ||
                separate.millisecond !== millisecond
            ) {
                return {
                    ok: false,
                    reason: 'invalid',
                    detail: 'the date-time cell and the time column disagree',
                }
            }
        } else {
            hour = separate.hour
            minute = separate.minute
            second = separate.second
            millisecond = separate.millisecond
        }
    }

    if (!isValidCalendarDate(year, month, day)) {
        return {
            ok: false,
            reason: 'invalid',
            detail: `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)} is not a real calendar date`,
        }
    }

    const isoDate = `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`
    const isoTime = `${pad(hour)}:${pad(minute)}:${pad(second)}${millisecond === 0 ? '' : `.${String(millisecond).padStart(3, '0')}`}`
    const wall: CivilDateTime = { year, month, day, hour, minute, second, millisecond }
    const wallAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, millisecond)

    if (offsetText !== undefined) {
        const offsetMinutes = parseOffsetMinutes(offsetText)
        if (offsetMinutes === null) {
            return {
                ok: false,
                reason: 'invalid',
                detail: `offset "${offsetText}" is out of range`,
            }
        }
        if (format === 'iso') {
            return { ok: true, iso: `${isoDate}T${isoTime}${formatOffsetMinutes(offsetMinutes)}` }
        }
        return { ok: true, iso: formatUtcIso(wallAsUtcMs - offsetMinutes * 60_000) }
    }

    if (timeZone === 'UTC') {
        return { ok: true, iso: formatUtcIso(wallAsUtcMs) }
    }
    const zoned = zonedWallTimeToUtcEpochMs(wall, timeZone)
    if (!zoned.ok) {
        return {
            ok: false,
            reason: zoned.reason,
            detail:
                zoned.reason === 'nonexistent_local_time'
                    ? `${isoDate} ${isoTime} does not exist in the ${timeZone} time zone`
                    : `${isoDate} ${isoTime} occurs twice in the ${timeZone} time zone`,
        }
    }
    return { ok: true, iso: formatUtcIso(zoned.epochMs) }
}


/**
 * Converts a naive wall time in `timeZone` to a UTC epoch. Probes the zone
 * offsets in effect around the wall time (±18h, wider than any real offset
 * from UTC) and keeps every offset whose instant round-trips back to the
 * same wall time: zero matches means the clocks jump over it (gap), two
 * matches mean the clocks repeat it (fold). Both are rejected by the caller
 * instead of guessed.
 */
function zonedWallTimeToUtcEpochMs(
    wall: CivilDateTime,
    timeZone: string
):
    | { readonly ok: true; readonly epochMs: number }
    | { readonly ok: false; readonly reason: 'nonexistent_local_time' | 'ambiguous_local_time' } {
    const wallAsUtcMs = Date.UTC(
        wall.year,
        wall.month - 1,
        wall.day,
        wall.hour,
        wall.minute,
        wall.second,
        wall.millisecond
    )
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    })
    const wallAsUtcAt = (epochMs: number): number => {
        const fields: Record<string, number> = {}
        for (const part of formatter.formatToParts(new Date(epochMs))) {
            if (part.type !== 'literal') fields[part.type] = Number(part.value)
        }
        const millisecond = ((epochMs % 1000) + 1000) % 1000
        return Date.UTC(
            fields['year']!,
            fields['month']! - 1,
            fields['day']!,
            fields['hour']!,
            fields['minute']!,
            fields['second']!,
            millisecond
        )
    }

    const offsets = new Set<number>()
    for (let probeHours = -18; probeHours <= 18; probeHours += 6) {
        const probe = wallAsUtcMs + probeHours * 3_600_000
        offsets.add(wallAsUtcAt(probe) - probe)
    }

    const matches: number[] = []
    for (const offset of offsets) {
        const candidate = wallAsUtcMs - offset
        if (wallAsUtcAt(candidate) === wallAsUtcMs && !matches.includes(candidate)) {
            matches.push(candidate)
        }
    }
    if (matches.length === 1) return { ok: true, epochMs: matches[0]! }
    if (matches.length > 1) return { ok: false, reason: 'ambiguous_local_time' }
    return { ok: false, reason: 'nonexistent_local_time' }
}

function pad(value: number): string {
    return String(value).padStart(2, '0')
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
    if (month < 1 || month > 12 || day < 1 || day > 31) return false
    const date = new Date(Date.UTC(year, month - 1, day))
    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
    )
}

/**
 * Rewrites parsed CSV records into the canonical Postdot import shape using a
 * column mapping. Returns one row per record with the mapped fields;
 * `scheduledAt` is an ISO 8601 string, or empty when the source date cell
 * (and time column, when configured) is empty, which the canonical importer
 * reads as a draft.
 *
 * Rejections are explicit `CsvImportMappingError`s, never silent drafts:
 * duplicate source headers, a source column mapped to two fields, a nonempty
 * date or time cell that is not a real date/time in the chosen format, an
 * ambiguous US/EU date when no `dateFormat` was supplied, and a naive time
 * that falls in a DST gap or fold for `timeZone`. An invalid `timeZone`
 * throws `DomainInvariantError` (`invalid_input`).
 */
export interface MappedCsvRow {
    readonly text: string
    readonly channels: string
    readonly scheduledAt: string
    readonly title: string
    readonly mediaUrl: string
    readonly link: string
    readonly tags: string
}

export interface MapCsvRecordsOptions {
    /**
     * Format of the scheduledAt source column. Omit to detect it from every
     * nonempty date cell in `records`: detection scans all rows, and an
     * ambiguous column (slashed or dashed dates that fit both US and EU
     * ordering) throws `ambiguous_date_format` instead of guessing.
     */
    readonly dateFormat?: CsvDateFormat
    readonly timeColumn?: string | null
    readonly channelMode?: 'column' | 'network-flags' | 'default'
    readonly networkFlagColumns?: readonly string[]
    readonly defaultChannel?: string
    /**
     * IANA time zone for naive source times (no offset in the cell). Omit to
     * read naive times as UTC, matching the canonical importer. Cells with
     * an explicit offset keep that offset regardless of this value.
     */
    readonly timeZone?: string
}

export function mapCsvRecords(
    headers: readonly string[],
    records: readonly (readonly string[])[],
    mapping: CsvColumnMapping,
    options: MapCsvRecordsOptions
): MappedCsvRow[] {
    assertNoDuplicateCsvHeaders(headers)
    assertMappingColumnsUnique(mapping, options.timeColumn ?? null)
    const timeZone = requireProjectTimeZone(options.timeZone)
    if (options.dateFormat !== undefined && !csvDateFormats.includes(options.dateFormat)) {
        throw new DomainInvariantError(
            'invalid_input',
            'dateFormat must be one of iso, us, eu',
            { field: 'dateFormat' }
        )
    }
    const columnIndex = (name: string | null): number =>
        name === null ? -1 : headers.findIndex(h => normalizeHeader(h) === normalizeHeader(name))

    const textIdx = columnIndex(mapping.text)
    const scheduledIdx = columnIndex(mapping.scheduledAt)
    const titleIdx = columnIndex(mapping.title)
    const channelsIdx = columnIndex(mapping.channels)
    const mediaIdx = columnIndex(mapping.mediaUrl)
    const linkIdx = columnIndex(mapping.link)
    const tagsIdx = columnIndex(mapping.tags)
    const timeIdx = columnIndex(options.timeColumn ?? null)

    const networkFlagIndexes = (options.networkFlagColumns ?? [])
        .map(name => ({ name, index: columnIndex(name) }))
        .filter(entry => entry.index >= 0)

    const channelMode = options.channelMode ?? 'column'
    const dateFormat = detectMappedDateFormat(
        options.dateFormat,
        headers,
        records,
        scheduledIdx,
        mapping.scheduledAt
    )

    return records.map((record, index) => {
        const cell = (index: number): string =>
            index >= 0 && index < record.length ? (record[index] ?? '').trim() : ''

        let channels = cell(channelsIdx)
        if (channelMode === 'network-flags' && networkFlagIndexes.length > 0) {
            const active = networkFlagIndexes
                .filter(({ index }) => {
                    const value = cell(index).toLowerCase()
                    return value === 'true' || value === '1' || value === 'yes' || value === 'x'
                })
                .map(({ name }) => name)
            channels = active.join(';')
        }
        if (channels === '' && options.defaultChannel !== undefined) {
            channels = options.defaultChannel
        }

        const dateRaw = cell(scheduledIdx)
        const timeRaw = timeIdx >= 0 ? cell(timeIdx) : ''
        let scheduledAt = ''
        if (scheduledIdx >= 0 && (dateRaw !== '' || timeRaw !== '')) {
            const rowNumber = index + 2
            if (dateRaw === '') {
                throw new CsvImportMappingError(
                    'invalid_date',
                    `Row ${rowNumber}: the "${options.timeColumn ?? 'time'}" column has "${timeRaw}" but the "${headers[scheduledIdx]!}" column is empty. Add a date or clear the time-column cell.`,
                    rowNumber
                )
            }
            const parsed = parseDateCellDetailed(dateRaw, dateFormat, timeRaw, timeZone)
            if (!parsed.ok) {
                const display =
                    timeRaw !== '' && !dateRaw.includes(':') ? `${dateRaw} ${timeRaw}` : dateRaw
                throw mappedDateCellError(parsed, display, rowNumber, dateFormat, timeZone)
            }
            scheduledAt = parsed.iso
        }

        return {
            text: cell(textIdx),
            channels,
            scheduledAt,
            title: cell(titleIdx),
            mediaUrl: cell(mediaIdx),
            link: cell(linkIdx),
            tags: cell(tagsIdx),
        }
    })
}

function assertMappingColumnsUnique(mapping: CsvColumnMapping, timeColumn: string | null): void {
    const labels: Record<CsvImportTargetField, string> = {
        text: 'post text',
        scheduledAt: 'scheduled time',
        title: 'title',
        channels: 'channels',
        mediaUrl: 'media URL',
        link: 'link',
        tags: 'tags',
    }
    const used = new Map<string, string>()
    const entries: readonly (readonly [string, string | null])[] = [
        ...csvImportTargetFields.map(
            (field): readonly [string, string | null] => [labels[field], mapping[field]]
        ),
        ['the separate time column', timeColumn],
    ]
    for (const [label, source] of entries) {
        if (source === null) continue
        const normalized = normalizeHeader(source)
        if (normalized === '') continue
        const existing = used.get(normalized)
        if (existing !== undefined) {
            throw new CsvImportMappingError(
                'mapping_conflict',
                `The column "${source}" is mapped to both ${existing} and ${label}. Map each source column to one import field.`
            )
        }
        used.set(normalized, label)
    }
}

function isAmbiguousSlashedOrDashedDate(value: string): boolean {
    const match = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/.exec(value)
    if (!match) return false
    const first = Number(match[1])
    const second = Number(match[2])
    return first >= 1 && first <= 12 && second >= 1 && second <= 12 && first !== second
}

function detectMappedDateFormat(
    supplied: CsvDateFormat | undefined,
    headers: readonly string[],
    records: readonly (readonly string[])[],
    scheduledIdx: number,
    scheduledHeader: string | null
): CsvDateFormat {
    if (supplied !== undefined) return supplied
    if (scheduledIdx < 0) return 'iso'
    const samples: string[] = []
    for (const record of records) {
        const value = (record[scheduledIdx] ?? '').trim()
        if (value !== '') samples.push(value)
    }
    if (samples.length === 0) return 'iso'
    const detection = detectDateFormat(samples)
    if (!detection.ambiguous) return detection.format
    const example = samples.find(isAmbiguousSlashedOrDashedDate) ?? samples[0]!
    const columnLabel = headers[scheduledIdx] ?? scheduledHeader ?? 'date'
    throw new CsvImportMappingError(
        'ambiguous_date_format',
        `The dates in the "${columnLabel}" column are ambiguous between US MM/DD/YYYY and European DD/MM/YYYY (for example "${example}"). Choose the date format before importing.`
    )
}

function mappedDateCellError(
    failure: Extract<DateCellParseResult, { ok: false }>,
    displayValue: string,
    rowNumber: number,
    format: CsvDateFormat,
    timeZone: string
): CsvImportMappingError {
    if (failure.reason === 'nonexistent_local_time') {
        return new CsvImportMappingError(
            'nonexistent_local_time',
            `Row ${rowNumber}: "${displayValue}" does not exist in the ${timeZone} time zone because the clocks move forward. Choose a time outside the gap.`,
            rowNumber
        )
    }
    if (failure.reason === 'ambiguous_local_time') {
        return new CsvImportMappingError(
            'ambiguous_local_time',
            `Row ${rowNumber}: "${displayValue}" occurs twice in the ${timeZone} time zone because the clocks move back. Choose a time outside the repeated hour.`,
            rowNumber
        )
    }
    return new CsvImportMappingError(
        'invalid_date',
        `Row ${rowNumber}: "${displayValue}" is not a valid ${dateFormatExpectation(format).label} date and time (${failure.detail}). Fix the cell or choose a different date format.`,
        rowNumber
    )
}

/**
 * Maps source account or network names to project channels. Returns a record
 * of source name to channel ID for names that match exactly one project
 * channel (case-insensitive, trimmed), and a list of source names that matched
 * none or too many.
 */
export function resolveChannelNameMapping(
    sourceNames: readonly string[],
    projectChannels: readonly { readonly id: string; readonly name: string }[]
): {
    readonly resolved: Readonly<Record<string, string>>
    readonly unmatched: readonly string[]
    readonly ambiguous: readonly string[]
} {
    const resolved: Record<string, string> = {}
    const unmatched: string[] = []
    const ambiguous: string[] = []

    for (const sourceName of sourceNames) {
        const wanted = sourceName.trim().toLowerCase()
        if (wanted === '') continue
        const matches = projectChannels.filter(
            channel => channel.name.trim().toLowerCase() === wanted
        )
        if (matches.length === 1) {
            resolved[sourceName] = matches[0]!.id
        } else if (matches.length > 1) {
            ambiguous.push(sourceName)
        } else {
            unmatched.push(sourceName)
        }
    }

    return { resolved, unmatched, ambiguous }
}

/**
 * Collects the distinct values in a column across records, for building a
 * channel mapping UI.
 */
export function distinctColumnValues(
    headers: readonly string[],
    records: readonly (readonly string[])[],
    columnName: string
): string[] {
    const index = headers.findIndex(h => normalizeHeader(h) === normalizeHeader(columnName))
    if (index < 0) return []
    const seen = new Set<string>()
    for (const record of records) {
        const value = (record[index] ?? '').trim()
        if (value === '') continue
        for (const token of value.split(/[,;]/)) {
            const trimmed = token.trim()
            if (trimmed !== '') seen.add(trimmed)
        }
    }
    return [...seen].sort()
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

/**
 * Hootsuite "Export scheduled posts" CSV.
 *
 * Documented at https://help.hootsuite.com/hc/en-us/articles/1260804305969
 * and https://help.hootsuite.com/hc/en-us/articles/1260804249930.
 * Columns: Date (MM/DD/YYYY HH:MM or DD/MM/YYYY HH:MM, 24h), Message, Link.
 * The export does not name the social profile in every format; the person
 * filters by account before exporting, so channels come from the default.
 */
export const hootsuitePreset: CsvImportPreset = {
    id: 'hootsuite',
    label: 'Hootsuite',
    verified: true,
    mapping: {
        text: 'Message',
        scheduledAt: 'Date',
        title: null,
        channels: null,
        mediaUrl: null,
        link: 'Link',
        tags: null,
    },
    dateFormat: 'us',
    dateTimeSeparator: 'space',
    hasSeparateTimeColumn: false,
    timeColumn: null,
    channelMode: 'default',
    networkFlagColumns: [],
}

/**
 * Metricool Planning calendar CSV export and bulk-upload template.
 *
 * Documented at https://help.metricool.com/en/article/how-to-schedule-posts-in-batch-with-a-csv-file-in-metricool-3wihqx/
 * Columns: Date (YYYY-MM-DD), Time (HH:MM:SS), Text, one boolean column per
 * network (Instagram, Facebook, Twitter, LinkedIn, ...), Picture Url 1..N,
 * Post Type. Network columns hold TRUE/FALSE, not account names.
 */
export const metricoolPreset: CsvImportPreset = {
    id: 'metricool',
    label: 'Metricool',
    verified: true,
    mapping: {
        text: 'Text',
        scheduledAt: 'Date',
        title: null,
        channels: null,
        mediaUrl: 'Picture Url 1',
        link: null,
        tags: null,
    },
    dateFormat: 'iso',
    dateTimeSeparator: 'space',
    hasSeparateTimeColumn: true,
    timeColumn: 'Time',
    channelMode: 'network-flags',
    networkFlagColumns: [
        'Instagram',
        'Facebook',
        'Twitter',
        'LinkedIn',
        'TikTok',
        'Pinterest',
        'YouTube',
        'Threads',
        'Bluesky',
        'Mastodon',
        'Google Business Profile',
    ],
}

export const csvImportPresets: readonly CsvImportPreset[] = [hootsuitePreset, metricoolPreset]

export function findPreset(id: string): CsvImportPreset | undefined {
    return csvImportPresets.find(preset => preset.id === id)
}

/**
 * Detects which preset, if any, matches a set of headers. Returns the preset
 * when every non-null mapping column is present in the headers.
 */
export function detectPreset(headers: readonly string[]): CsvImportPreset | undefined {
    const normalized = headers.map(normalizeHeader)
    for (const preset of csvImportPresets) {
        if (!preset.verified) continue
        const required = [
            preset.mapping.text,
            preset.mapping.scheduledAt,
            preset.timeColumn,
        ].filter((column): column is string => column !== null)
        if (required.every(column => normalized.includes(normalizeHeader(column)))) {
            return preset
        }
    }
    return undefined
}
