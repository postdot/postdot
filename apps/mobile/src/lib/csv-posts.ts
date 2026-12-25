import {
    csvDateFormatReady,
    excludeCsvRows,
    remapCsvRowNumbers,
    type CsvDateFormatChoice,
    type CsvImportResult,
    type CsvImportRowResult,
} from '@postdot/core/csv-import'

import { sharedJson, type SharedConnection } from './api'
import { studioKey, type StudioMessageKey } from './studio-messages'

export const CSV_FIELDS = [
    { key: 'text', label: studioKey('csv_import_mapping_field_text_label') },
    { key: 'scheduledAt', label: studioKey('csv_import_mapping_field_date_label') },
    { key: 'title', label: studioKey('csv_import_mapping_field_title') },
    { key: 'channels', label: studioKey('csv_import_mapping_field_channel_label') },
    { key: 'mediaUrl', label: studioKey('csv_import_mapping_field_media_label') },
    { key: 'link', label: studioKey('csv_import_mapping_field_link_label') },
    { key: 'tags', label: studioKey('csv_import_mapping_field_tags_label') },
] as const

export type CsvField = (typeof CSV_FIELDS)[number]['key']
export type CsvMapping = Readonly<Record<CsvField, string | null>>

export const DATE_FORMATS: Readonly<Record<CsvDateFormatChoice, StudioMessageKey>> = {
    iso: studioKey('csv_import_mapping_date_format_iso_label'),
    us: studioKey('csv_import_mapping_date_format_us_label'),
    eu: studioKey('csv_import_mapping_date_format_eu_label'),
}

/** The tools whose exports the server reads by itself. */
export const CSV_PRESETS = [
    { id: 'hootsuite', label: 'Hootsuite' },
    { id: 'metricool', label: 'Metricool' },
] as const

interface Detection {
    readonly headers: readonly string[]
    readonly detected: CsvMapping
    readonly preset: { readonly id: string; readonly label: string } | null
    readonly dateFormat: CsvDateFormatChoice
    readonly dateFormatAmbiguous: boolean
    readonly channelValues: readonly string[]
}

/** A file being imported, and how it is read. */
export interface CsvFile {
    readonly name: string
    readonly csv: string
    /** The same for every attempt with this file: a second one never makes a post twice. */
    readonly importId: string
    readonly headers: readonly string[]
    readonly channelValues: readonly string[]
    readonly ambiguousDates: boolean
    readonly dateFormat: CsvDateFormatChoice | null
    readonly mapping: CsvMapping
    readonly presetId: string | null
    readonly channelIds: Readonly<Record<string, string>>
    readonly defaultChannelIds: readonly string[]
    /** Rows already settled by an attempt. */
    readonly settled: readonly CsvImportRowResult[]
}

interface Named {
    readonly id: string
    readonly name: string
}

const plain = (name: string) => name.trim().toLowerCase()

export function csvFileFrom(
    { name, csv, importId }: Pick<CsvFile, 'name' | 'csv' | 'importId'>,
    found: Detection,
    channels: readonly Named[]
): CsvFile {
    const channelIds: Record<string, string> = {}
    for (const value of found.channelValues) {
        // Two channels of one name are for the person to tell apart.
        const same = channels.filter(channel => plain(channel.name) === plain(value))
        if (same.length === 1) channelIds[value] = same[0]!.id
    }
    return {
        name,
        csv,
        importId,
        headers: found.headers,
        channelValues: found.channelValues,
        ambiguousDates: found.dateFormatAmbiguous,
        dateFormat: found.dateFormatAmbiguous ? null : found.dateFormat,
        mapping: found.detected,
        presetId: found.preset?.id ?? null,
        channelIds,
        defaultChannelIds: [],
        settled: [],
    }
}

/** A column fills one field: given to another, it leaves the first. */
export function withColumn(file: CsvFile, field: CsvField, header: string | null): CsvFile {
    const mapping = Object.fromEntries(
        CSV_FIELDS.map(({ key }) => [
            key,
            key === field
                ? header
                : header !== null && file.mapping[key] === header
                  ? null
                  : file.mapping[key],
        ])
    ) as Record<CsvField, string | null>
    return {
        ...file,
        mapping,
        // Metricool says its networks in columns of their own; a channel column replaces them.
        presetId: field === 'channels' && file.presetId === 'metricool' ? null : file.presetId,
    }
}

export const canBeRead = (file: CsvFile): boolean =>
    file.mapping.text !== null && csvDateFormatReady(file.ambiguousDates, file.dateFormat)

const path = (projectId: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/posts/import-csv`

export async function detectCsv(
    connection: SharedConnection,
    projectId: string,
    csv: string
): Promise<Detection> {
    return (await sharedJson(connection, `${path(projectId)}/detect`, {
        method: 'POST',
        body: { csv },
    })) as Detection
}

const reading = (file: CsvFile, timeZone: string) => ({
    defaultChannelIds: file.defaultChannelIds,
    ...(file.presetId === null ? {} : { preset: file.presetId }),
    mapping: file.mapping,
    dateFormat: file.dateFormat ?? 'iso',
    timeZone,
    ...(Object.keys(file.channelIds).length === 0 ? {} : { channelNameToId: file.channelIds }),
})

/** What the rest of the file would make. Nothing is created. */
export async function previewCsv(
    connection: SharedConnection,
    projectId: string,
    file: CsvFile,
    timeZone: string
): Promise<readonly CsvImportRowResult[]> {
    const done = file.settled.filter(({ status }) => status === 'created')
    const left = excludeCsvRows(file.csv, new Set(done.map(({ rowNumber }) => rowNumber)))
    if (left.keptRowNumbers.length === 0) return []
    const result = (await sharedJson(connection, path(projectId), {
        method: 'POST',
        body: { csv: left.csv, dryRun: true, ...reading(file, timeZone) },
    })) as CsvImportResult
    return remapCsvRowNumbers(result.rows, left.keptRowNumbers)
}

/** The server fetches the media of up to a hundred rows before it answers. */
const IMPORT_TIMEOUT_MS = 180_000

export async function importCsv(
    connection: SharedConnection,
    projectId: string,
    file: CsvFile,
    timeZone: string
): Promise<CsvImportResult> {
    return (await sharedJson(
        connection,
        path(projectId),
        {
            method: 'POST',
            // The whole file every time: the server answers for the rows it already made.
            body: {
                csv: file.csv,
                dryRun: false,
                importId: file.importId,
                ...reading(file, timeZone),
            },
        },
        IMPORT_TIMEOUT_MS
    )) as CsvImportResult
}

/** Settled rows and those still to come, in the order of the file. */
export function rowsInOrder(
    settled: readonly CsvImportRowResult[],
    next: readonly CsvImportRowResult[]
): readonly CsvImportRowResult[] {
    const known = new Set(settled.map(({ rowNumber }) => rowNumber))
    return [...settled, ...next.filter(({ rowNumber }) => !known.has(rowNumber))].sort(
        (a, b) => a.rowNumber - b.rowNumber
    )
}

export function withResult(file: CsvFile, { rows }: CsvImportResult): CsvFile {
    const settled = rows.filter(({ status }) => status === 'created' || status === 'in_progress')
    return { ...file, settled: rowsInOrder(settled, file.settled) }
}
