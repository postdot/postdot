import {
    CsvImportMappingError,
    DomainInvariantError,
    findDuplicateCsvHeaders,
    detectColumnMapping,
    detectDateFormat,
    detectPreset,
    distinctColumnValues,
    findPreset,
    mapCsvRecords,
    resolveChannelNameMapping,
    type CsvColumnMapping,
    type CsvDateFormat,
    type CsvImportPreset,
} from '@postdot/core'

import { parseCsvRecords, normalizeCsvHeader } from './csv-parser'

export interface CsvMappingDetectionResult {
    readonly headers: readonly string[]
    readonly detected: CsvColumnMapping
    readonly preset: CsvImportPreset | null
    readonly dateFormat: CsvDateFormat
    readonly dateFormatAmbiguous: boolean
    readonly channelValues: readonly string[]
    readonly rowCount: number
}

export interface CsvMappingApplyOptions {
    readonly mapping: CsvColumnMapping
    readonly dateFormat?: CsvDateFormat
    readonly timeColumn?: string | null
    readonly channelMode?: 'column' | 'network-flags' | 'default'
    readonly networkFlagColumns?: readonly string[]
    readonly channelNameToId?: Readonly<Record<string, string>>
    readonly defaultChannelName?: string
    /**
     * IANA time zone for date and time values that carry no offset. Values
     * with an explicit offset keep it. Forwarded to the core mapper's
     * `timeZone` option.
     */
    readonly timeZone?: string
}

export interface CsvMappingApplyResult {
    readonly ok: boolean
    readonly csv?: string
    readonly error?: string
    readonly mediaUrls: readonly { readonly rowNumber: number; readonly url: string }[]
}

/**
 * Reads the CSV, detects its columns and returns everything the mapping step
 * needs to render: headers, the auto-detected mapping, any matching preset,
 * the detected date format and the distinct channel values.
 */
export function detectCsvMapping(csv: string): CsvMappingDetectionResult | { error: string } {
    let records: string[][]
    try {
        records = parseCsvRecords(csv)
    } catch (error) {
        return { error: error instanceof Error ? error.message : 'The CSV could not be parsed.' }
    }
    if (records.length === 0) return { error: 'The CSV file is empty.' }

    const headers = records[0]!.map(h => h.trim())
    const dataRecords = records.slice(1)
    if (findDuplicateCsvHeaders(headers).length > 0)
        return { error: 'Rename duplicate column headers before importing.' }
    const detected = detectColumnMapping(headers)
    const preset = detectPreset(headers) ?? null

    const dateSamples: string[] = []
    const dateColumnName = detected.scheduledAt ?? preset?.mapping.scheduledAt ?? null
    if (dateColumnName !== null) {
        const dateIdx = headers.findIndex(
            h => normalizeCsvHeader(h) === normalizeCsvHeader(dateColumnName)
        )
        if (dateIdx >= 0) {
            for (const record of dataRecords) {
                const value = (record[dateIdx] ?? '').trim()
                if (value !== '') dateSamples.push(value)
            }
        }
    }
    const dateDetection =
        dateSamples.length > 0
            ? detectDateFormat(dateSamples)
            : { format: preset?.dateFormat ?? ('iso' as const), ambiguous: false }

    const channelColumnName = detected.channels ?? preset?.mapping.channels ?? null
    const channelValues =
        channelColumnName !== null
            ? distinctColumnValues(headers, dataRecords, channelColumnName)
            : preset?.channelMode === 'network-flags'
              ? preset.networkFlagColumns.filter(col =>
                    headers.some(h => normalizeCsvHeader(h) === normalizeCsvHeader(col))
                )
              : []

    return {
        headers,
        detected,
        preset,
        dateFormat: dateDetection.format,
        dateFormatAmbiguous: dateDetection.ambiguous,
        channelValues,
        rowCount: dataRecords.length,
    }
}

/**
 * Rewrites a source CSV into Postdot's canonical import shape using the given
 * mapping. Returns the rewritten CSV text plus any media URLs found, keyed by
 * row number, so the caller can import them through the media pipeline.
 */
export function applyCsvMapping(
    csv: string,
    options: CsvMappingApplyOptions
): CsvMappingApplyResult {
    let records: string[][]
    try {
        records = parseCsvRecords(csv)
    } catch (error) {
        return {
            ok: false,
            error: error instanceof Error ? error.message : 'The CSV could not be parsed.',
            mediaUrls: [],
        }
    }
    if (records.length === 0) {
        return { ok: false, error: 'The CSV file is empty.', mediaUrls: [] }
    }

    const headers = records[0]!.map(h => h.trim())
    const dataRecords = records.slice(1)

    let mapped
    try {
        mapped = mapCsvRecords(headers, dataRecords, options.mapping, {
            dateFormat: options.dateFormat,
            timeColumn: options.timeColumn,
            channelMode: options.channelMode,
            networkFlagColumns: options.networkFlagColumns,
            defaultChannel: options.defaultChannelName,
            timeZone: options.timeZone,
        })
    } catch (error) {
        if (error instanceof CsvImportMappingError || error instanceof DomainInvariantError)
            return { ok: false, error: error.message, mediaUrls: [] }
        throw error
    }

    const mediaUrls: { rowNumber: number; url: string }[] = []
    const canonicalHeaders = ['text', 'channels', 'scheduled_at', 'title']
    const hasMedia = mapped.some(row => row.mediaUrl !== '')
    const hasLink = mapped.some(row => row.link !== '')
    const hasTags = mapped.some(row => row.tags !== '')

    if (hasMedia) canonicalHeaders.push('media_url')
    if (hasLink) canonicalHeaders.push('link')
    if (hasTags) canonicalHeaders.push('tags')

    const escapeField = (value: string): string => {
        if (/[",\r\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`
        return value
    }

    const rows = mapped.map((row, index) => {
        const rowNumber = index + 2

        let channels = row.channels
        if (options.channelNameToId !== undefined && channels !== '') {
            const tokens = channels
                .split(/[,;]/)
                .map(t => t.trim())
                .filter(t => t !== '')
            const resolved = tokens.map(token => {
                const mapped_id = options.channelNameToId![token]
                return mapped_id ?? token
            })
            channels = resolved.join(';')
        }

        if (row.mediaUrl !== '') mediaUrls.push({ rowNumber, url: row.mediaUrl })

        const cells = [row.text, channels, row.scheduledAt, row.title]
        if (hasMedia) cells.push(row.mediaUrl)
        if (hasLink) cells.push(row.link)
        if (hasTags) cells.push(row.tags)
        return cells.map(escapeField).join(',')
    })

    const rewritten = [canonicalHeaders.join(','), ...rows].join('\r\n') + '\r\n'
    return { ok: true, csv: rewritten, mediaUrls }
}

/**
 * Resolves source channel names from the CSV against project channels,
 * returning the name-to-id map plus any unmatched or ambiguous names.
 */
export function resolveCsvChannelNames(
    csv: string,
    channelColumn: string | null,
    projectChannels: readonly { readonly id: string; readonly name: string }[]
): {
    readonly resolved: Readonly<Record<string, string>>
    readonly unmatched: readonly string[]
    readonly ambiguous: readonly string[]
} {
    if (channelColumn === null) return { resolved: {}, unmatched: [], ambiguous: [] }

    let records: string[][]
    try {
        records = parseCsvRecords(csv)
    } catch {
        return { resolved: {}, unmatched: [], ambiguous: [] }
    }
    if (records.length === 0) return { resolved: {}, unmatched: [], ambiguous: [] }

    const headers = records[0]!.map(h => h.trim())
    const sourceNames = distinctColumnValues(headers, records.slice(1), channelColumn)
    return resolveChannelNameMapping(sourceNames, projectChannels)
}

export { findPreset }
