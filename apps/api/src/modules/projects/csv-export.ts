/**
 * RFC 4180 CSV writer for project publications and the Bulk CSV import
 * template.
 *
 * Two contracts hold for every document this module writes.
 *
 * 1. The text is a valid RFC 4180 document. `,` separates fields, a field
 *    holding a comma, a double quote, CR or LF is wrapped in double quotes, an
 *    inner double quote is doubled, and every record ends with CRLF. The text
 *    is UTF-8 with no byte order mark, so `text/csv; charset=utf-8` describes
 *    it exactly.
 * 2. No cell can be read as a formula (CWE-1236). Excel, Google Sheets and
 *    LibreOffice evaluate a cell that starts with `=`, `+`, `-` or `@`, also
 *    after leading spaces or line feeds, and some versions after a leading tab
 *    or CR. Such a value gets a leading apostrophe, which forces plain text.
 */
import type { PublicationCsvExportRow } from '@postdot/db'

/** Characters a spreadsheet reads as the start of a formula. */
const formulaTriggers = new Set(['=', '+', '-', '@', '\t', '\r'])

/**
 * Force a value to be read as text.
 *
 * The check skips leading spaces and line feeds because a spreadsheet trims them
 * before it evaluates a cell, so a cell reading `\n=1+1` is as dangerous as
 * `=1+1`. A leading tab or CR is a trigger on its own, so it is not skipped.
 */
export function neutralizeCsvFormula(value: string): string {
    const candidate = value.replace(/^[ \n]+/, '')[0]
    if (candidate === undefined) return value
    return formulaTriggers.has(candidate) ? `'${value}` : value
}

/**
 * Quote one RFC 4180 field after neutralizing a formula prefix. A number is not a text a
 * person wrote: it stays a number, a negative one included.
 */
export function serializeCsvField(value: string | number): string {
    if (typeof value === 'number') return String(value)
    const text = neutralizeCsvFormula(value)
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/** One RFC 4180 record, ending with CRLF. */
export function serializeCsvRecord(values: readonly (string | number)[]): string {
    return `${values.map(serializeCsvField).join(',')}\r\n`
}

/** A whole RFC 4180 document: the header record, then one record per row. */
export function serializeCsvDocument(
    headers: readonly string[],
    rows: readonly (readonly (string | number)[])[]
): string {
    return rows.reduce(
        (document, row) => document + serializeCsvRecord(row),
        serializeCsvRecord(headers)
    )
}

/** The columns of the publication export, in their stable order. */
export const publicationCsvHeaders = [
    'id',
    'channel',
    'status',
    'scheduled_at',
    'published_at',
    'title',
    'body',
    'tags',
    'platform_url',
] as const

/**
 * Separator inside the tags cell. A semicolon is what `validateCsvImport`
 * accepts for a channel list, and it keeps the cell readable without quoting.
 */
const tagSeparator = ';'

/** An absent timestamp is an empty cell, never an epoch date. */
function isoDate(timestamp: number | null): string {
    return timestamp === null ? '' : new Date(timestamp).toISOString()
}

/**
 * The publication export.
 *
 * Rows keep the order the store returns, so two exports of the same data are
 * byte-identical. Every cell is written through the serializer, which is what
 * makes a title starting with `=` harmless in a spreadsheet.
 */
export function publicationCsvDocument(rows: readonly PublicationCsvExportRow[]): string {
    return serializeCsvDocument(
        publicationCsvHeaders,
        rows.map(row => [
            row.id,
            row.channelName,
            row.state,
            isoDate(row.scheduledAt),
            isoDate(row.publishedAt),
            row.title ?? '',
            row.body ?? '',
            row.tagNames.join(tagSeparator),
            row.platformUrl ?? '',
        ])
    )
}

/** The headers `validateCsvImport` resolves, in the order a person reads them. */
export const postImportTemplateHeaders = ['text', 'channels', 'scheduled_at', 'title'] as const

/**
 * The import template: the exact headers the import reads and one clean
 * example row.
 *
 * The example stays a draft with an empty `scheduled_at` so downloading it can
 * never schedule work by accident. `channelName` is the project's own channel
 * when it has one, so the example passes validation as it stands.
 */
export function postImportTemplateDocument(channelName?: string): string {
    return serializeCsvDocument(postImportTemplateHeaders, [
        ['Our new collection arrives on Friday.', channelName ?? '', '', 'Friday collection'],
    ])
}
