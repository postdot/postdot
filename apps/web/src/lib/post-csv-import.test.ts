import { describe, expect, it } from 'bun:test'

import {
    buildCsvTemplate,
    csvDateFormatReady,
    csvMediaColumnHasValues,
    excludeCsvRows,
    parseCsvText,
    remapCsvRowNumbers,
} from './post-csv-import'

describe('CSV import template', () => {
    it('offers the documented headers and quotes fields that need it', () => {
        const template = buildCsvTemplate('Main, channel', Date.UTC(2026, 0, 1))
        const lines = template.trimEnd().split('\r\n')
        expect(lines[0]).toBe('text,channels,scheduled_at,title')
        expect(lines[1]).toContain('"Main, channel"')
        expect(lines[2]).toContain('2026-01-08T00:00:00Z')
        expect(lines[2]).toContain(
            '"This post is scheduled ahead of time, with a comma in the text."'
        )
    })

    it('neutralizes spreadsheet formula prefixes in field values', () => {
        const template = buildCsvTemplate('=SUM(A1:A2)', Date.UTC(2026, 0, 1))
        expect(template).toContain("'=SUM(A1:A2)")
        expect(buildCsvTemplate('  @channel', Date.UTC(2026, 0, 1))).toContain("'  @channel")
        expect(buildCsvTemplate('+channel', Date.UTC(2026, 0, 1))).toContain("'+channel")
        expect(buildCsvTemplate('-channel', Date.UTC(2026, 0, 1))).toContain("'-channel")
    })

    it('works without a channel name', () => {
        expect(buildCsvTemplate(undefined, Date.UTC(2026, 0, 1))).toContain(
            'Our new collection arrives on Friday.,,,Friday collection'
        )
    })
})

describe('CSV text parsing for retry exclusion', () => {
    it('reads quoted commas, doubled quotes, embedded newlines and CRLF rows', () => {
        const records = parseCsvText(
            'text,channels\r\n"Hello, ""world""\nsecond line",Main\r\nplain,Other\n'
        )
        expect(records).toEqual([
            ['text', 'channels'],
            ['Hello, "world"\nsecond line', 'Main'],
            ['plain', 'Other'],
        ])
    })

    it('strips a byte order mark and adds no phantom row after a trailing newline', () => {
        expect(parseCsvText('\uFEFFa,b\n1,2\n')).toEqual([
            ['a', 'b'],
            ['1', '2'],
        ])
        expect(parseCsvText('')).toEqual([])
    })
})

describe('excludeCsvRows', () => {
    const csv = 'text,channels\nFirst,Main\nSecond,Main\nThird,Main\n'

    it('drops created rows and reports the source row numbers that remain', () => {
        const result = excludeCsvRows(csv, new Set([2, 4]))
        expect(result.keptRowNumbers).toEqual([3])
        expect(parseCsvText(result.csv)).toEqual([
            ['text', 'channels'],
            ['Second', 'Main'],
        ])
    })

    it('returns the file unchanged when no row is excluded', () => {
        const result = excludeCsvRows(csv, new Set())
        expect(result.csv).toBe(csv)
        expect(result.keptRowNumbers).toEqual([2, 3, 4])
    })

    it('keeps an excluded-free rebuild faithful for quoted and formula-like text', () => {
        const source = 'text,channels\n"=SUM(A1:A2)",Main\n"Hello, world",Main\nLast,Main\n'
        const result = excludeCsvRows(source, new Set([2]))
        expect(parseCsvText(result.csv)).toEqual([
            ['text', 'channels'],
            ['Hello, world', 'Main'],
            ['Last', 'Main'],
        ])
        // Rebuilds for the import API must not add the template download guard.
        expect(result.csv).not.toContain("'=SUM")
    })

    it('keeps only the header when every data row was created', () => {
        const result = excludeCsvRows(csv, new Set([2, 3, 4]))
        expect(result.keptRowNumbers).toEqual([])
        expect(parseCsvText(result.csv)).toEqual([['text', 'channels']])
    })
})

describe('remapCsvRowNumbers', () => {
    it('maps server row numbers from a filtered file back to source rows', () => {
        const rows = [
            { rowNumber: 2, status: 'created' as const },
            { rowNumber: 3, status: 'error' as const },
        ]
        expect(remapCsvRowNumbers(rows, [3, 5])).toEqual([
            { rowNumber: 3, status: 'created' },
            { rowNumber: 5, status: 'error' },
        ])
    })

    it('keeps the given number when the kept list does not line up', () => {
        expect(remapCsvRowNumbers([{ rowNumber: 7 }], [])).toEqual([{ rowNumber: 7 }])
    })
})

describe('csvMediaColumnHasValues', () => {
    it('sees media values only in the mapped column', () => {
        const csv = 'Text,Picture Url 1\nHello,\nWorld,https://example.com/a.jpg\n'
        expect(csvMediaColumnHasValues(csv, 'Picture Url 1')).toBe(true)
        expect(csvMediaColumnHasValues('Text,Picture Url 1\nHello,\n', 'Picture Url 1')).toBe(false)
        expect(csvMediaColumnHasValues(csv, null)).toBe(false)
        expect(csvMediaColumnHasValues(csv, 'Missing')).toBe(false)
    })
})

describe('csvDateFormatReady', () => {
    it('requires an explicit choice only for ambiguous slash dates', () => {
        expect(csvDateFormatReady(true, null)).toBe(false)
        expect(csvDateFormatReady(true, 'eu')).toBe(true)
        expect(csvDateFormatReady(false, null)).toBe(true)
        expect(csvDateFormatReady(false, 'iso')).toBe(true)
    })
})
