/**
 * Column mapping and preset detection for CSV post imports.
 *
 * A person arriving from another scheduling tool holds a CSV whose columns
 * carry the source tool's names. This module detects what each column holds,
 * maps it to Postdot's import fields, and rewrites the rows into the canonical
 * shape `validateCsvImport` already reads. Presets encode the documented
 * export layout of a known tool so the mapping arrives pre-filled.
 */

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
        .trim()
        .toLowerCase()
        .replace(/[\s\-_]+/g, '')
}

function headerMatchesField(header: string, field: CsvImportTargetField): boolean {
    const normalized = normalizeHeader(header)
    return headerHints[field].some(hint => normalizeHeader(hint) === normalized)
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
const usDatePattern = /^\d{1,2}\/\d{1,2}\/\d{4}/
const euDatePattern = /^\d{1,2}\.\d{1,2}\.\d{4}/
const euDashedPattern = /^\d{1,2}-\d{1,2}-\d{4}/

/**
 * Detects the date format from sample cell values. Returns the format and
 * whether the samples are ambiguous between US and EU ordering (for example
 * 03/04/2026 could be March 4 or April 3).
 */
export function detectDateFormat(samples: readonly string[]): CsvDateFormatDetection {
    let sawIso = false
    let sawSlashed = false
    let sawDotted = false
    let sawDashed = false
    let slashForcesUs = false
    let slashForcesEu = false
    let slashAmbiguous = false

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
        if (euDashedPattern.test(trimmed) && !isoDatePattern.test(trimmed)) {
            sawDashed = true
        }
    }

    if (sawIso && !sawSlashed && !sawDotted && !sawDashed) {
        return { format: 'iso', ambiguous: false }
    }
    if (sawDotted) return { format: 'eu', ambiguous: false }
    if (sawDashed && !sawSlashed) return { format: 'eu', ambiguous: false }
    if (sawSlashed) {
        if (slashForcesEu && !slashForcesUs) return { format: 'eu', ambiguous: false }
        if (slashForcesUs && !slashForcesEu) return { format: 'us', ambiguous: false }
        if (slashForcesEu && slashForcesUs) return { format: 'us', ambiguous: true }
        return { format: 'us', ambiguous: slashAmbiguous }
    }
    return { format: 'iso', ambiguous: false }
}

/**
 * Parses a date/time cell according to a known format. Returns an ISO 8601
 * string suitable for `parseImportTimestamp`, or null when the value does not
 * match the format.
 */
export function parseDateCell(
    value: string,
    format: CsvDateFormat,
    timeValue?: string
): string | null {
    const trimmed = value.trim()
    if (trimmed === '') return null

    const time = timeValue?.trim() ?? ''
    const timePart = parseTimePart(time)

    if (format === 'iso') {
        if (!isoDatePattern.test(trimmed)) return null
        if (timePart === null && time !== '') return null
        if (trimmed.includes('T') || trimmed.includes(' ')) {
            return normalizeIsoDateTime(trimmed)
        }
        return timePart !== null ? `${trimmed}T${timePart}:00Z` : `${trimmed}T00:00:00Z`
    }

    if (format === 'us') {
        const match =
            /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(trimmed)
        if (!match) return null
        const month = Number(match[1])
        const day = Number(match[2])
        const year = Number(match[3])
        if (!isValidCalendarDate(year, month, day)) return null
        const hour =
            match[4] !== undefined
                ? Number(match[4])
                : timePart !== null
                  ? Number(timePart.slice(0, 2))
                  : 0
        const minute =
            match[5] !== undefined
                ? Number(match[5])
                : timePart !== null
                  ? Number(timePart.slice(3, 5))
                  : 0
        const second = match[6] !== undefined ? Number(match[6]) : 0
        if (hour > 23 || minute > 59 || second > 59) return null
        return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}Z`
    }

    // eu
    const dottedMatch =
        /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(trimmed)
    const dashedMatch =
        /^(\d{1,2})-(\d{1,2})-(\d{4})(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(trimmed)
    const match = dottedMatch ?? dashedMatch
    if (!match) return null
    const day = Number(match[1])
    const month = Number(match[2])
    const year = Number(match[3])
    if (!isValidCalendarDate(year, month, day)) return null
    const hour =
        match[4] !== undefined
            ? Number(match[4])
            : timePart !== null
              ? Number(timePart.slice(0, 2))
              : 0
    const minute =
        match[5] !== undefined
            ? Number(match[5])
            : timePart !== null
              ? Number(timePart.slice(3, 5))
              : 0
    const second = match[6] !== undefined ? Number(match[6]) : 0
    if (hour > 23 || minute > 59 || second > 59) return null
    return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}Z`
}

function parseTimePart(value: string): string | null {
    if (value === '') return null
    const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(value)
    if (!match) return null
    const hour = Number(match[1])
    const minute = Number(match[2])
    if (hour > 23 || minute > 59) return null
    return `${pad(hour)}:${pad(minute)}`
}

function normalizeIsoDateTime(value: string): string {
    const trimmed = value.trim()
    if (trimmed.endsWith('Z') || /^[+-]\d{2}:?\d{2}$/.test(trimmed.slice(-6))) return trimmed
    return `${trimmed}Z`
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
 * column mapping. Returns new records with headers `text`, `channels`,
 * `scheduled_at`, `title` plus any extra columns the mapping produces
 * (`media_url`, `link`, `tags`).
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

export function mapCsvRecords(
    headers: readonly string[],
    records: readonly (readonly string[])[],
    mapping: CsvColumnMapping,
    options: {
        readonly dateFormat: CsvDateFormat
        readonly timeColumn?: string | null
        readonly channelMode?: 'column' | 'network-flags' | 'default'
        readonly networkFlagColumns?: readonly string[]
        readonly defaultChannel?: string
    }
): MappedCsvRow[] {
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

    return records.map(record => {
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
        const scheduledAt =
            dateRaw === '' ? '' : (parseDateCell(dateRaw, options.dateFormat, timeRaw) ?? '')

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
