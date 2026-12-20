export interface CsvImportRowResult {
    readonly rowNumber: number
    readonly status: 'valid' | 'created' | 'error' | 'in_progress'
    readonly error?: string
    readonly resolvedChannels: readonly { readonly id: string; readonly name: string }[]
    readonly scheduledAt: number | null
    readonly textPreview: string
    readonly postId?: string
    /** The row was already created by an earlier attempt under the same import id. */
    readonly replayed?: boolean
}

export interface CsvImportResult {
    readonly dryRun: boolean
    readonly createdCount: number
    readonly failedCount: number
    readonly rows: readonly CsvImportRowResult[]
}

export const MAX_CSV_IMPORT_BYTES = 512 * 1024

/**
 * Keep a field from being read as a spreadsheet formula. A spreadsheet
 * starts a formula on `=`, `+`, `-` or `@`, also after leading whitespace
 * or control characters. Prefixing an apostrophe forces plain text.
 */
function neutralizeFormulaPrefix(value: string): string {
    if (value.length === 0) return value
    if (value.charCodeAt(0) < 32) return `'${value}`
    const trimmed = value.replace(/^\s+/, '')
    if (trimmed.length === 0) return value
    const candidate = trimmed[0]!
    if (candidate === '=' || candidate === '+' || candidate === '-' || candidate === '@') {
        return `'${value}`
    }
    return value
}

function escapeCsvField(value: string): string {
    const text = neutralizeFormulaPrefix(value)
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/**
 * Sample file a person can edit in a spreadsheet. The scheduled example sits
 * a week after `now` so the template stays usable whenever it downloads.
 */
export function buildCsvTemplate(channelName: string | undefined, now = Date.now()): string {
    const scheduled = new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 19) + 'Z'
    const rows = [
        ['text', 'channels', 'scheduled_at', 'title'],
        ['Our new collection arrives on Friday.', channelName ?? '', '', 'Friday collection'],
        [
            'This post is scheduled ahead of time, with a comma in the text.',
            channelName ?? '',
            scheduled,
            '',
        ],
        ['A draft without a scheduled time stays a draft.', '', '', ''],
    ]
    return rows.map(row => row.map(escapeCsvField).join(',')).join('\r\n') + '\r\n'
}

/**
 * Reads CSV text into records for client-side row filtering. Mirrors the
 * server reader's shape (quoted fields, embedded newlines, doubled quotes,
 * BOM, CRLF or LF) without rejecting a file: the server already accepted it
 * during preview, so a lenient read only has to count rows faithfully.
 */
export function parseCsvText(input: string): string[][] {
    const text = input.startsWith('\uFEFF') ? input.slice(1) : input
    const records: string[][] = []
    let record: string[] = []
    let field = ''
    let inQuotes = false
    let fieldStarted = false

    const endField = () => {
        record.push(field)
        field = ''
        fieldStarted = false
    }
    const endRecord = () => {
        endField()
        records.push(record)
        record = []
    }

    for (let index = 0; index < text.length; index++) {
        const char = text[index]!
        if (inQuotes) {
            if (char === '"') {
                if (text[index + 1] === '"') {
                    field += '"'
                    index++
                } else {
                    inQuotes = false
                }
            } else {
                field += char
            }
            continue
        }
        if (char === '"' && !fieldStarted && field === '') {
            inQuotes = true
            fieldStarted = true
            continue
        }
        if (char === ',') {
            endField()
            continue
        }
        if (char === '\r' || char === '\n') {
            if (char === '\r' && text[index + 1] === '\n') index++
            endRecord()
            continue
        }
        field += char
        fieldStarted = true
    }
    if (inQuotes || fieldStarted || field !== '' || record.length > 0) endRecord()
    return records
}

/** Plain RFC 4180 quoting for rebuilds sent back to the import API. */
function quoteCsvField(value: string): string {
    return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
}

/**
 * Removes already-created rows (by source row number, header is row 1) so a
 * retry after a partial import never creates the same post twice. Returns
 * the rebuilt CSV plus the source row numbers still present, in order, so
 * server row numbers from the filtered file can be mapped back.
 */
export function excludeCsvRows(
    csv: string,
    excludedRowNumbers: ReadonlySet<number>
): { readonly csv: string; readonly keptRowNumbers: number[] } {
    const records = parseCsvText(csv)
    if (records.length === 0) return { csv, keptRowNumbers: [] }
    const keptRowNumbers: number[] = []
    const keptRecords: string[][] = [records[0]!]
    records.slice(1).forEach((record, index) => {
        const rowNumber = index + 2
        if (!excludedRowNumbers.has(rowNumber)) {
            keptRowNumbers.push(rowNumber)
            keptRecords.push(record)
        }
    })
    if (keptRowNumbers.length === records.length - 1) {
        return { csv, keptRowNumbers }
    }
    const rebuilt = keptRecords.map(row => row.map(quoteCsvField).join(',')).join('\r\n') + '\r\n'
    return { csv: rebuilt, keptRowNumbers }
}

/** Maps row numbers reported for a filtered CSV back to source row numbers. */
export function remapCsvRowNumbers<T extends { readonly rowNumber: number }>(
    rows: readonly T[],
    keptRowNumbers: readonly number[]
): T[] {
    return rows.map(row => {
        const sourceRowNumber = keptRowNumbers[row.rowNumber - 2]
        return sourceRowNumber === undefined ? row : { ...row, rowNumber: sourceRowNumber }
    })
}

/** Whether the mapped media column holds any value the import would fetch. */
export function csvMediaColumnHasValues(csv: string, mediaHeader: string | null): boolean {
    if (mediaHeader === null) return false
    const records = parseCsvText(csv)
    if (records.length < 2) return false
    const column = records[0]!.findIndex(header => header.trim() === mediaHeader.trim())
    if (column < 0) return false
    return records.slice(1).some(record => (record[column] ?? '').trim() !== '')
}

export type CsvDateFormatChoice = 'iso' | 'us' | 'eu'

/**
 * Slash dates such as 03/04/2026 read two ways. When detection finds them
 * ambiguous, the person must choose a format instead of inheriting a guess.
 */
export function csvDateFormatReady(
    ambiguous: boolean,
    choice: CsvDateFormatChoice | null
): boolean {
    return !ambiguous || choice !== null
}
