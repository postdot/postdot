/**
 * Minimal RFC 4180 CSV reader for post imports.
 *
 * Handles quoted fields, embedded newlines, doubled quotes, a UTF-8 byte
 * order mark and CRLF or LF row endings. It deliberately has no dependency
 * and no streaming mode: callers bound the payload size before parsing.
 */
export class CsvParseError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'CsvParseError'
    }
}

export function parseCsvRecords(input: string): string[][] {
    const text = input.startsWith('\uFEFF') ? input.slice(1) : input
    const records: string[][] = []
    let record: string[] = []
    let field = ''
    let inQuotes = false
    let quotedField = false
    let afterQuote = false
    let fieldStarted = false

    const endField = () => {
        record.push(field)
        field = ''
        quotedField = false
        afterQuote = false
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
                    afterQuote = true
                }
            } else {
                field += char
            }
            continue
        }
        if (afterQuote) {
            if (char === ',' || char === '\r' || char === '\n') {
                afterQuote = false
            } else if (char === ' ' || char === '\t') {
                continue
            } else {
                throw new CsvParseError(
                    `Unexpected character ${JSON.stringify(char)} after a closing quote`
                )
            }
        }
        if (char === '"' && !fieldStarted && field === '') {
            inQuotes = true
            quotedField = true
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

    if (inQuotes) throw new CsvParseError('Unterminated quoted field')
    if (fieldStarted || field !== '' || record.length > 0 || quotedField) endRecord()

    return records.filter(
        candidate =>
            !(candidate.length === 1 && candidate[0] === '') &&
            !candidate.every(value => value.trim() === '')
    )
}

export function normalizeCsvHeader(value: string): string {
    return value
        .trim()
        .replace(/^\uFEFF/, '')
        .toLowerCase()
}
