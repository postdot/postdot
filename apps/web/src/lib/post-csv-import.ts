export interface CsvImportRowResult {
    readonly rowNumber: number
    readonly status: 'valid' | 'created' | 'error'
    readonly error?: string
    readonly resolvedChannels: readonly { readonly id: string; readonly name: string }[]
    readonly scheduledAt: number | null
    readonly textPreview: string
    readonly postId?: string
}

export interface CsvImportResult {
    readonly dryRun: boolean
    readonly createdCount: number
    readonly failedCount: number
    readonly rows: readonly CsvImportRowResult[]
}

export const MAX_CSV_IMPORT_BYTES = 512 * 1024

function escapeCsvField(value: string): string {
    return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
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
