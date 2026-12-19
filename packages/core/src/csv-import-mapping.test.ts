import { describe, expect, it } from 'bun:test'

import {
    CsvImportMappingError,
    detectColumnMapping,
    detectDateFormat,
    detectPreset,
    distinctColumnValues,
    findDuplicateCsvHeaders,
    findPreset,
    hootsuitePreset,
    mapCsvRecords,
    metricoolPreset,
    parseDateCell,
    resolveChannelNameMapping,
} from './csv-import-mapping'

function captureCsvMappingError(run: () => unknown): CsvImportMappingError {
    try {
        run()
    } catch (error) {
        expect(error).toBeInstanceOf(CsvImportMappingError)
        return error as CsvImportMappingError
    }
    throw new Error('expected the mapping to throw CsvImportMappingError')
}

describe('detectColumnMapping', () => {
    it('maps Postdot canonical headers to themselves', () => {
        const mapping = detectColumnMapping(['text', 'channels', 'scheduled_at', 'title'])
        expect(mapping.text).toBe('text')
        expect(mapping.channels).toBe('channels')
        expect(mapping.scheduledAt).toBe('scheduled_at')
        expect(mapping.title).toBe('title')
    })

    it('maps Hootsuite export headers', () => {
        const mapping = detectColumnMapping(['Date', 'Message', 'Link'])
        expect(mapping.scheduledAt).toBe('Date')
        expect(mapping.text).toBe('Message')
        expect(mapping.link).toBe('Link')
    })

    it('maps Metricool export headers', () => {
        const mapping = detectColumnMapping([
            'Date',
            'Time',
            'Text',
            'Instagram',
            'Facebook',
            'Picture Url 1',
        ])
        expect(mapping.scheduledAt).toBe('Date')
        expect(mapping.text).toBe('Text')
        expect(mapping.mediaUrl).toBe('Picture Url 1')
    })

    it('leaves unknown headers unmapped', () => {
        const mapping = detectColumnMapping(['foo', 'bar', 'baz'])
        expect(mapping.text).toBeNull()
        expect(mapping.scheduledAt).toBeNull()
        expect(mapping.channels).toBeNull()
    })

    it('assigns each header to at most one field', () => {
        const mapping = detectColumnMapping(['text', 'message'])
        const assigned = [mapping.text, mapping.scheduledAt, mapping.title].filter(
            value => value !== null
        )
        expect(new Set(assigned).size).toBe(assigned.length)
    })

    it('handles case and separator differences', () => {
        const mapping = detectColumnMapping(['Text', 'SCHEDULED_AT', 'Channel-Name'])
        expect(mapping.text).toBe('Text')
        expect(mapping.scheduledAt).toBe('SCHEDULED_AT')
    })
})

describe('detectDateFormat', () => {
    it('detects ISO 8601 dates', () => {
        expect(detectDateFormat(['2026-02-01', '2026-12-25T09:00:00Z'])).toEqual({
            format: 'iso',
            ambiguous: false,
        })
    })

    it('detects US slashed dates when day exceeds 12', () => {
        expect(detectDateFormat(['02/25/2026 09:00', '12/31/2026 14:30'])).toEqual({
            format: 'us',
            ambiguous: false,
        })
    })

    it('detects EU slashed dates when first part exceeds 12', () => {
        expect(detectDateFormat(['25/02/2026 09:00', '31/12/2026 14:30'])).toEqual({
            format: 'eu',
            ambiguous: false,
        })
    })

    it('flags ambiguous slashed dates when both parts are 12 or below', () => {
        const result = detectDateFormat(['03/04/2026 09:00'])
        expect(result.ambiguous).toBe(true)
    })

    it('detects EU dotted dates', () => {
        expect(detectDateFormat(['25.02.2026 09:00'])).toEqual({
            format: 'eu',
            ambiguous: false,
        })
    })

    it('detects EU dashed dates that are not ISO', () => {
        expect(detectDateFormat(['25-02-2026 09:00'])).toEqual({
            format: 'eu',
            ambiguous: false,
        })
    })

    it('detects US dashed dates when the second part exceeds 12', () => {
        expect(detectDateFormat(['02-25-2026 09:00', '12-31-2026 14:30'])).toEqual({
            format: 'us',
            ambiguous: false,
        })
    })

    it('flags ambiguous dashed dates when both parts are 12 or below', () => {
        expect(detectDateFormat(['03-04-2026 09:00'])).toEqual({ format: 'eu', ambiguous: true })
    })

    it('does not flag slashed dates whose parts are equal', () => {
        expect(detectDateFormat(['04/04/2026 09:00']).ambiguous).toBe(false)
    })

    it('defaults to ISO for empty samples', () => {
        expect(detectDateFormat([])).toEqual({ format: 'iso', ambiguous: false })
        expect(detectDateFormat(['', ''])).toEqual({ format: 'iso', ambiguous: false })
    })
})

describe('parseDateCell', () => {
    it('parses ISO date-only cells', () => {
        expect(parseDateCell('2026-02-01', 'iso')).toBe('2026-02-01T00:00:00Z')
    })

    it('parses ISO date-time cells', () => {
        expect(parseDateCell('2026-02-01T09:30:00Z', 'iso')).toBe('2026-02-01T09:30:00Z')
        expect(parseDateCell('2026-02-01 09:30:00', 'iso')).toBe('2026-02-01T09:30:00Z')
    })

    it('combines ISO date with a separate time column', () => {
        expect(parseDateCell('2026-02-01', 'iso', '09:30:00')).toBe('2026-02-01T09:30:00Z')
        expect(parseDateCell('2026-02-01', 'iso', '09:30')).toBe('2026-02-01T09:30:00Z')
    })

    it('parses US slashed dates', () => {
        expect(parseDateCell('02/25/2026 09:30', 'us')).toBe('2026-02-25T09:30:00Z')
        expect(parseDateCell('12/31/2026 14:45:30', 'us')).toBe('2026-12-31T14:45:30Z')
    })

    it('parses US slashed date with separate time', () => {
        expect(parseDateCell('02/25/2026', 'us', '09:30')).toBe('2026-02-25T09:30:00Z')
    })

    it('parses EU dotted dates', () => {
        expect(parseDateCell('25.02.2026 09:30', 'eu')).toBe('2026-02-25T09:30:00Z')
    })

    it('parses EU dashed dates', () => {
        expect(parseDateCell('25-02-2026 09:30', 'eu')).toBe('2026-02-25T09:30:00Z')
    })

    it('returns null for empty cells', () => {
        expect(parseDateCell('', 'iso')).toBeNull()
        expect(parseDateCell('', 'us')).toBeNull()
        expect(parseDateCell('', 'eu')).toBeNull()
    })

    it('returns null for values that do not match the format', () => {
        expect(parseDateCell('not-a-date', 'iso')).toBeNull()
        expect(parseDateCell('2026-02-01', 'us')).toBeNull()
        expect(parseDateCell('02/25/2026', 'eu')).toBeNull()
    })

    it('returns null for impossible calendar dates', () => {
        expect(parseDateCell('02/30/2026 09:00', 'us')).toBeNull()
        expect(parseDateCell('13/01/2026 09:00', 'us')).toBeNull()
    })

    it('returns null for invalid times', () => {
        expect(parseDateCell('02/25/2026 25:00', 'us')).toBeNull()
        expect(parseDateCell('2026-02-01', 'iso', '25:00')).toBeNull()
    })

    it('parses EU slashed dates', () => {
        expect(parseDateCell('25/02/2026 09:30', 'eu')).toBe('2026-02-25T09:30:00Z')
        expect(parseDateCell('03/04/2026', 'eu')).toBe('2026-04-03T00:00:00Z')
    })

    it('parses US dashed dates', () => {
        expect(parseDateCell('02-25-2026 09:30', 'us')).toBe('2026-02-25T09:30:00Z')
    })

    it('rejects impossible ISO calendar dates and out-of-range times', () => {
        expect(parseDateCell('2026-02-30', 'iso')).toBeNull()
        expect(parseDateCell('2026-02-29', 'iso')).toBeNull()
        expect(parseDateCell('2024-02-29', 'iso')).toBe('2024-02-29T00:00:00Z')
        expect(parseDateCell('2026-13-01', 'iso')).toBeNull()
        expect(parseDateCell('2026-02-01T24:00:00Z', 'iso')).toBeNull()
        expect(parseDateCell('2026-02-01T09:60:00Z', 'iso')).toBeNull()
        expect(parseDateCell('2026-02-01T09:30:60Z', 'iso')).toBeNull()
    })

    it('rejects trailing garbage after an otherwise valid value', () => {
        expect(parseDateCell('2026-02-01T09:30:00Zjunk', 'iso')).toBeNull()
        expect(parseDateCell('02/25/2026 09:30 junk', 'us')).toBeNull()
        expect(parseDateCell('25/02/2026x', 'eu')).toBeNull()
    })

    it('honors explicit offsets in ISO cells', () => {
        expect(parseDateCell('2026-02-01T09:30:00+02:00', 'iso')).toBe('2026-02-01T09:30:00+02:00')
        expect(parseDateCell('2026-02-01T09:30:00+0200', 'iso')).toBe('2026-02-01T09:30:00+02:00')
        expect(parseDateCell('2026-02-01T09:30:00-05:00', 'iso')).toBe('2026-02-01T09:30:00-05:00')
        expect(parseDateCell('2026-02-01T09:30:00z', 'iso')).toBe('2026-02-01T09:30:00Z')
        expect(parseDateCell('2026-02-01T09:30:00+25:00', 'iso')).toBeNull()
    })

    it('honors seconds from a separate time column and rejects disagreements', () => {
        expect(parseDateCell('2026-02-01', 'iso', '09:30:45')).toBe('2026-02-01T09:30:45Z')
        expect(parseDateCell('2026-02-01', 'iso', '09:30:60')).toBeNull()
        expect(parseDateCell('02/25/2026 09:30', 'us', '09:30:00')).toBe('2026-02-25T09:30:00Z')
        expect(parseDateCell('02/25/2026 09:30', 'us', '10:00')).toBeNull()
    })

    it('reads naive times in the supplied time zone across DST offsets', () => {
        expect(parseDateCell('25/02/2026 09:30', 'eu', undefined, { timeZone: 'Europe/Paris' })).toBe(
            '2026-02-25T08:30:00Z'
        )
        expect(parseDateCell('15/07/2026 09:30', 'eu', undefined, { timeZone: 'Europe/Paris' })).toBe(
            '2026-07-15T07:30:00Z'
        )
        expect(parseDateCell('2026-01-15', 'iso', '09:30', { timeZone: 'Asia/Kathmandu' })).toBe(
            '2026-01-15T03:45:00Z'
        )
        expect(parseDateCell('15/01/2026 00:30', 'eu', undefined, { timeZone: 'Europe/Paris' })).toBe(
            '2026-01-14T23:30:00Z'
        )
    })

    it('lets an explicit offset win over the supplied time zone', () => {
        expect(
            parseDateCell('2026-07-15T09:30:00+02:00', 'iso', undefined, {
                timeZone: 'America/New_York',
            })
        ).toBe('2026-07-15T09:30:00+02:00')
        expect(
            parseDateCell('07/15/2026 09:30+02:00', 'us', undefined, {
                timeZone: 'America/New_York',
            })
        ).toBe('2026-07-15T07:30:00Z')
    })

    it('returns null for naive times in a DST gap or fold', () => {
        expect(
            parseDateCell('29/03/2026 02:30', 'eu', undefined, { timeZone: 'Europe/Paris' })
        ).toBeNull()
        expect(
            parseDateCell('25/10/2026 02:30', 'eu', undefined, { timeZone: 'Europe/Paris' })
        ).toBeNull()
        expect(
            parseDateCell('05/04/2026 01:45', 'eu', undefined, { timeZone: 'Australia/Lord_Howe' })
        ).toBeNull()
    })

    it('throws for an invalid time zone', () => {
        expect(() =>
            parseDateCell('2026-01-15', 'iso', undefined, { timeZone: 'not-a-zone' })
        ).toThrow('timeZone must be a valid IANA time zone identifier')
    })
})

describe('mapCsvRecords', () => {
    it('maps canonical Postdot headers through unchanged', () => {
        const headers = ['text', 'channels', 'scheduled_at', 'title']
        const records = [
            ['Hello world', 'Main channel', '2026-02-01T09:00:00Z', 'Greeting'],
            ['Second post', 'Main channel', '', ''],
        ]
        const mapping = detectColumnMapping(headers)
        const rows = mapCsvRecords(headers, records, mapping, { dateFormat: 'iso' })
        expect(rows).toHaveLength(2)
        expect(rows[0]!.text).toBe('Hello world')
        expect(rows[0]!.channels).toBe('Main channel')
        expect(rows[0]!.scheduledAt).toBe('2026-02-01T09:00:00Z')
        expect(rows[0]!.title).toBe('Greeting')
        expect(rows[1]!.scheduledAt).toBe('')
    })

    it('maps Hootsuite records with US date format', () => {
        const headers = ['Date', 'Message', 'Link']
        const records = [
            ['02/25/2026 09:30', 'Check out our blog!', 'https://example.com'],
            ['12/31/2026 14:00', 'New year post', ''],
        ]
        const rows = mapCsvRecords(headers, records, hootsuitePreset.mapping, {
            dateFormat: 'us',
            defaultChannel: 'Main channel',
        })
        expect(rows[0]!.text).toBe('Check out our blog!')
        expect(rows[0]!.scheduledAt).toBe('2026-02-25T09:30:00Z')
        expect(rows[0]!.link).toBe('https://example.com')
        expect(rows[0]!.channels).toBe('Main channel')
        expect(rows[1]!.scheduledAt).toBe('2026-12-31T14:00:00Z')
    })

    it('maps Metricool records with separate date and time columns', () => {
        const headers = ['Date', 'Time', 'Text', 'Instagram', 'Facebook', 'Picture Url 1']
        const records = [
            [
                '2026-02-25',
                '09:30:00',
                'Hello from Metricool',
                'TRUE',
                'FALSE',
                'https://example.com/photo.jpg',
            ],
            ['2026-03-01', '14:00:00', 'Second post', 'FALSE', 'TRUE', ''],
        ]
        const rows = mapCsvRecords(headers, records, metricoolPreset.mapping, {
            dateFormat: 'iso',
            timeColumn: 'Time',
            channelMode: 'network-flags',
            networkFlagColumns: ['Instagram', 'Facebook'],
        })
        expect(rows[0]!.text).toBe('Hello from Metricool')
        expect(rows[0]!.scheduledAt).toBe('2026-02-25T09:30:00Z')
        expect(rows[0]!.channels).toBe('Instagram')
        expect(rows[0]!.mediaUrl).toBe('https://example.com/photo.jpg')
        expect(rows[1]!.channels).toBe('Facebook')
        expect(rows[1]!.mediaUrl).toBe('')
    })

    it('throws for an unparseable nonempty date instead of producing a draft', () => {
        const headers = ['Date', 'Message']
        const records = [['not-a-date', 'Hello']]
        const error = captureCsvMappingError(() =>
            mapCsvRecords(headers, records, hootsuitePreset.mapping, { dateFormat: 'us' })
        )
        expect(error.code).toBe('invalid_date')
        expect(error.rowNumber).toBe(2)
        expect(error.message).toContain('"not-a-date"')
        expect(error.message).toContain('Row 2')
    })

    it('keeps genuinely empty dates as drafts', () => {
        const headers = ['Date', 'Message']
        const rows = mapCsvRecords(
            headers,
            [
                ['', 'Draft post'],
                ['25/02/2026 09:30', 'Scheduled post'],
            ],
            hootsuitePreset.mapping,
            { dateFormat: 'eu' }
        )
        expect(rows[0]!.scheduledAt).toBe('')
        expect(rows[1]!.scheduledAt).toBe('2026-02-25T09:30:00Z')
    })

    it('throws when a separate time column is invalid or lacks a date', () => {
        const headers = ['Date', 'Time', 'Text']
        const mapping = { ...metricoolPreset.mapping }
        const invalidTime = captureCsvMappingError(() =>
            mapCsvRecords(headers, [['2026-02-25', '25:00', 'Hello']], mapping, {
                dateFormat: 'iso',
                timeColumn: 'Time',
            })
        )
        expect(invalidTime.code).toBe('invalid_date')
        expect(invalidTime.rowNumber).toBe(2)

        const missingDate = captureCsvMappingError(() =>
            mapCsvRecords(headers, [['', '09:30:00', 'Hello']], mapping, {
                dateFormat: 'iso',
                timeColumn: 'Time',
            })
        )
        expect(missingDate.code).toBe('invalid_date')
        expect(missingDate.message).toContain('09:30:00')
    })

    it('throws on ambiguous dates when no format is supplied', () => {
        const headers = ['Date', 'Message']
        const error = captureCsvMappingError(() =>
            mapCsvRecords(
                headers,
                [['03/04/2026 09:00', 'Hello']],
                hootsuitePreset.mapping,
                {}
            )
        )
        expect(error.code).toBe('ambiguous_date_format')
        expect(error.rowNumber).toBeNull()
        expect(error.message).toContain('03/04/2026 09:00')
        expect(error.message).toContain('Choose the date format')
    })

    it('parses ambiguous dates when a format is supplied', () => {
        const headers = ['Date', 'Message']
        const rows = mapCsvRecords(
            headers,
            [['03/04/2026 09:00', 'Hello']],
            hootsuitePreset.mapping,
            { dateFormat: 'eu' }
        )
        expect(rows[0]!.scheduledAt).toBe('2026-04-03T09:00:00Z')
    })

    it('detects the date format across all rows, not only the first ones', () => {
        const headers = ['Date', 'Message']
        const ambiguousRows = Array.from({ length: 25 }, () => ['03/04/2026 09:00', 'Hello'])

        const euRows = mapCsvRecords(
            headers,
            [...ambiguousRows, ['25/04/2026 09:00', 'Forcing row']],
            hootsuitePreset.mapping,
            {}
        )
        expect(euRows[0]!.scheduledAt).toBe('2026-04-03T09:00:00Z')
        expect(euRows.at(-1)!.scheduledAt).toBe('2026-04-25T09:00:00Z')

        const usRows = mapCsvRecords(
            headers,
            [...ambiguousRows, ['04/25/2026 09:00', 'Forcing row']],
            hootsuitePreset.mapping,
            {}
        )
        expect(usRows[0]!.scheduledAt).toBe('2026-03-04T09:00:00Z')
        expect(usRows.at(-1)!.scheduledAt).toBe('2026-04-25T09:00:00Z')
    })

    it('throws on duplicate column headers', () => {
        const error = captureCsvMappingError(() =>
            mapCsvRecords(
                ['Date', 'Message', 'date'],
                [['25/02/2026 09:30', 'Hello', 'extra']],
                hootsuitePreset.mapping,
                { dateFormat: 'eu' }
            )
        )
        expect(error.code).toBe('duplicate_header')
        expect(error.message).toContain('"date"')
    })

    it('throws when one source column is mapped to two fields', () => {
        const error = captureCsvMappingError(() =>
            mapCsvRecords(
                ['Date', 'Message'],
                [['Hello', 'World']],
                {
                    text: 'Date',
                    scheduledAt: 'Date',
                    title: null,
                    channels: null,
                    mediaUrl: null,
                    link: null,
                    tags: null,
                },
                { dateFormat: 'eu' }
            )
        )
        expect(error.code).toBe('mapping_conflict')
    })

    it('applies the time zone to naive source times and rejects DST gaps and folds', () => {
        const headers = ['Date', 'Message']
        const rows = mapCsvRecords(
            headers,
            [['25/02/2026 09:30', 'Hello']],
            hootsuitePreset.mapping,
            { dateFormat: 'eu', timeZone: 'Europe/Paris' }
        )
        expect(rows[0]!.scheduledAt).toBe('2026-02-25T08:30:00Z')

        const gap = captureCsvMappingError(() =>
            mapCsvRecords(headers, [['29/03/2026 02:30', 'Hello']], hootsuitePreset.mapping, {
                dateFormat: 'eu',
                timeZone: 'Europe/Paris',
            })
        )
        expect(gap.code).toBe('nonexistent_local_time')
        expect(gap.rowNumber).toBe(2)

        const fold = captureCsvMappingError(() =>
            mapCsvRecords(headers, [['25/10/2026 02:30', 'Hello']], hootsuitePreset.mapping, {
                dateFormat: 'eu',
                timeZone: 'Europe/Paris',
            })
        )
        expect(fold.code).toBe('ambiguous_local_time')
        expect(fold.rowNumber).toBe(2)
    })

    it('throws for an invalid time zone in mapping options', () => {
        expect(() =>
            mapCsvRecords(['Date', 'Message'], [['2026-02-25', 'Hello']], hootsuitePreset.mapping, {
                dateFormat: 'iso',
                timeZone: 'not-a-zone',
            })
        ).toThrow('timeZone must be a valid IANA time zone identifier')
    })
})

describe('findDuplicateCsvHeaders', () => {
    it('reports repeated headers as written', () => {
        expect(findDuplicateCsvHeaders(['Date', 'Message', 'Date'])).toEqual(['Date'])
    })

    it('compares headers case-insensitively, ignoring separators', () => {
        expect(findDuplicateCsvHeaders(['Picture Url 1', 'picture_url_1', 'Date', 'date'])).toEqual(
            ['picture_url_1', 'date']
        )
    })

    it('ignores empty header names', () => {
        expect(findDuplicateCsvHeaders(['text', '', 'channels', ''])).toEqual([])
    })
})

describe('resolveChannelNameMapping', () => {
    const channels = [
        { id: 'ch-1', name: 'Main channel' },
        { id: 'ch-2', name: 'Second channel' },
    ]

    it('resolves exact case-insensitive name matches', () => {
        const result = resolveChannelNameMapping(['Main channel', 'Second channel'], channels)
        expect(result.resolved['Main channel']).toBe('ch-1')
        expect(result.resolved['Second channel']).toBe('ch-2')
        expect(result.unmatched).toHaveLength(0)
        expect(result.ambiguous).toHaveLength(0)
    })

    it('resolves case-insensitive matches', () => {
        const result = resolveChannelNameMapping(['main channel'], channels)
        expect(result.resolved['main channel']).toBe('ch-1')
    })

    it('reports unmatched source names', () => {
        const result = resolveChannelNameMapping(['Unknown account'], channels)
        expect(result.unmatched).toEqual(['Unknown account'])
        expect(Object.keys(result.resolved)).toHaveLength(0)
    })

    it('reports ambiguous names that match multiple channels', () => {
        const duplicateChannels = [
            { id: 'ch-1', name: 'Main channel' },
            { id: 'ch-2', name: 'main channel' },
        ]
        const result = resolveChannelNameMapping(['Main channel'], duplicateChannels)
        expect(result.ambiguous).toEqual(['Main channel'])
    })

    it('ignores empty source names', () => {
        const result = resolveChannelNameMapping(['', '  '], channels)
        expect(result.unmatched).toHaveLength(0)
        expect(result.ambiguous).toHaveLength(0)
    })
})

describe('distinctColumnValues', () => {
    it('collects sorted distinct values from a column', () => {
        const headers = ['channels', 'text']
        const records = [
            ['Main channel;Second channel', 'Hello'],
            ['Main channel', 'World'],
            ['Third channel', 'Again'],
        ]
        expect(distinctColumnValues(headers, records, 'channels')).toEqual([
            'Main channel',
            'Second channel',
            'Third channel',
        ])
    })

    it('splits comma and semicolon separated values', () => {
        const headers = ['channels']
        const records = [['A,B;C', '']]
        expect(distinctColumnValues(headers, records, 'channels')).toEqual(['A', 'B', 'C'])
    })

    it('returns empty for a missing column', () => {
        expect(distinctColumnValues(['text'], [['hello']], 'channels')).toEqual([])
    })
})

describe('presets', () => {
    it('finds the Hootsuite preset by id', () => {
        expect(findPreset('hootsuite')).toBe(hootsuitePreset)
    })

    it('finds the Metricool preset by id', () => {
        expect(findPreset('metricool')).toBe(metricoolPreset)
    })

    it('returns undefined for an unknown preset id', () => {
        expect(findPreset('nonexistent')).toBeUndefined()
    })

    it('detects the Hootsuite preset from its headers', () => {
        expect(detectPreset(['Date', 'Message', 'Link'])).toBe(hootsuitePreset)
    })

    it('detects the Metricool preset from its headers', () => {
        expect(detectPreset(['Date', 'Time', 'Text', 'Instagram'])).toBe(metricoolPreset)
    })

    it('returns undefined when no preset matches', () => {
        expect(detectPreset(['text', 'channels', 'scheduled_at'])).toBeUndefined()
    })

    it('marks both presets as verified', () => {
        expect(hootsuitePreset.verified).toBe(true)
        expect(metricoolPreset.verified).toBe(true)
    })
})

describe('preset fixtures', () => {
    it('Hootsuite fixture: documented export layout parses end to end', () => {
        // Layout documented at https://help.hootsuite.com/hc/en-us/articles/1260804305969
        const csv = [
            'Date,Message,Link',
            '"02/25/2026 09:30","Check out our latest blog post!",https://example.com/blog',
            '"12/31/2026 14:00","New year announcement",',
        ].join('\r\n')
        const lines = csv.split('\r\n')
        const headers = lines[0]!.split(',')
        const records = lines.slice(1).map(line => {
            const cells: string[] = []
            let current = ''
            let inQuotes = false
            for (let i = 0; i < line.length; i++) {
                const char = line[i]!
                if (char === '"') {
                    inQuotes = !inQuotes
                } else if (char === ',' && !inQuotes) {
                    cells.push(current)
                    current = ''
                } else {
                    current += char
                }
            }
            cells.push(current)
            return cells
        })
        const rows = mapCsvRecords(headers, records, hootsuitePreset.mapping, {
            dateFormat: 'us',
            defaultChannel: 'Main channel',
        })
        expect(rows).toHaveLength(2)
        expect(rows[0]!.text).toBe('Check out our latest blog post!')
        expect(rows[0]!.scheduledAt).toBe('2026-02-25T09:30:00Z')
        expect(rows[0]!.link).toBe('https://example.com/blog')
        expect(rows[1]!.text).toBe('New year announcement')
        expect(rows[1]!.scheduledAt).toBe('2026-12-31T14:00:00Z')
        expect(rows[1]!.link).toBe('')
    })

    it('Metricool fixture: documented export layout parses end to end', () => {
        // Layout documented at https://help.metricool.com/en/article/how-to-schedule-posts-in-batch-with-a-csv-file-in-metricool-3wihqx/
        const headers = [
            'Date',
            'Time',
            'Text',
            'Instagram',
            'Facebook',
            'Twitter',
            'Picture Url 1',
        ]
        const records = [
            [
                '2026-02-25',
                '09:30:00',
                'Check out our new product!',
                'TRUE',
                'TRUE',
                'FALSE',
                'https://example.com/product.jpg',
            ],
            ['2026-03-01', '14:00:00', 'Big news coming soon!', 'FALSE', 'FALSE', 'TRUE', ''],
        ]
        const rows = mapCsvRecords(headers, records, metricoolPreset.mapping, {
            dateFormat: 'iso',
            timeColumn: 'Time',
            channelMode: 'network-flags',
            networkFlagColumns: ['Instagram', 'Facebook', 'Twitter'],
        })
        expect(rows).toHaveLength(2)
        expect(rows[0]!.text).toBe('Check out our new product!')
        expect(rows[0]!.scheduledAt).toBe('2026-02-25T09:30:00Z')
        expect(rows[0]!.channels).toBe('Instagram;Facebook')
        expect(rows[0]!.mediaUrl).toBe('https://example.com/product.jpg')
        expect(rows[1]!.channels).toBe('Twitter')
        expect(rows[1]!.mediaUrl).toBe('')
    })
})
