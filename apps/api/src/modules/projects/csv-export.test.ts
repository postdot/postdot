import { describe, expect, test } from 'bun:test'

import type { PublicationCsvExportRow } from '@postdot/db'

import {
    neutralizeCsvFormula,
    postImportTemplateDocument,
    postImportTemplateHeaders,
    publicationCsvDocument,
    publicationCsvHeaders,
    serializeCsvDocument,
    serializeCsvField,
    serializeCsvRecord,
} from './csv-export'
import { validateCsvImport } from './csv-import'
import { parseCsvRecords } from './csv-parser'

function publication(overrides: Partial<PublicationCsvExportRow> = {}): PublicationCsvExportRow {
    return {
        id: 'publication-1',
        channelName: 'Main channel',
        state: 'scheduled',
        scheduledAt: Date.UTC(2026, 1, 1, 9),
        publishedAt: null,
        title: 'Friday collection',
        body: 'Our new collection arrives on Friday.',
        tagNames: ['Product', 'Launch'],
        platformUrl: null,
        ...overrides,
    }
}

describe('CSV field serialization', () => {
    test('leaves a plain value unquoted', () => {
        expect(serializeCsvField('Main channel')).toBe('Main channel')
        expect(serializeCsvField('')).toBe('')
    })

    test('quotes a value holding a comma, a quote, CR or LF', () => {
        expect(serializeCsvField('Draft, with a comma')).toBe('"Draft, with a comma"')
        expect(serializeCsvField('He said "hello"')).toBe('"He said ""hello"""')
        expect(serializeCsvField('two\nlines')).toBe('"two\nlines"')
        expect(serializeCsvField('carriage\rreturn')).toBe('"carriage\rreturn"')
    })

    test('doubles every inner quote of a quoted value', () => {
        expect(serializeCsvField('""')).toBe('""""""')
    })

    test('keeps UTF-8 text and emoji untouched', () => {
        expect(serializeCsvField('Les cafés déjà là')).toBe('Les cafés déjà là')
        expect(serializeCsvField('Launch day 🚀 for the team')).toBe('Launch day 🚀 for the team')
    })

    test('ends a record with CRLF and joins fields with commas', () => {
        expect(serializeCsvRecord(['a', 'b', 'c'])).toBe('a,b,c\r\n')
        expect(serializeCsvDocument(['x', 'y'], [['1', '2']])).toBe('x,y\r\n1,2\r\n')
        expect(serializeCsvDocument(['only'], [])).toBe('only\r\n')
    })
})

describe('spreadsheet formula neutralization', () => {
    test('prefixes every formula trigger with an apostrophe', () => {
        expect(neutralizeCsvFormula('=CMD()')).toBe("'=CMD()")
        expect(neutralizeCsvFormula('+1+1')).toBe("'+1+1")
        expect(neutralizeCsvFormula('-2+3')).toBe("'-2+3")
        expect(neutralizeCsvFormula('@SUM(A1)')).toBe("'@SUM(A1)")
        expect(neutralizeCsvFormula('\t=1')).toBe("'\t=1")
        expect(neutralizeCsvFormula('\r=1')).toBe("'\r=1")
    })

    test('looks past leading spaces, which no spreadsheet trims for safety', () => {
        expect(neutralizeCsvFormula('  =1+1')).toBe("'  =1+1")
        expect(neutralizeCsvFormula('   @import')).toBe("'   @import")
    })

    test('looks past a leading line feed, so the trigger keeps its apostrophe', () => {
        expect(neutralizeCsvFormula('\n=1+1')).toBe("'\n=1+1")
        expect(neutralizeCsvFormula('\n\n@import')).toBe("'\n\n@import")
        expect(neutralizeCsvFormula(' \n +1+1')).toBe("' \n +1+1")
    })

    test('leaves a line feed outside a formula alone', () => {
        expect(neutralizeCsvFormula('\nFriday collection')).toBe('\nFriday collection')
        expect(neutralizeCsvFormula('\n')).toBe('\n')
    })

    test('leaves ordinary text and an empty value alone', () => {
        expect(neutralizeCsvFormula('Friday collection')).toBe('Friday collection')
        expect(neutralizeCsvFormula('2 + 2')).toBe('2 + 2')
        expect(neutralizeCsvFormula('')).toBe('')
        expect(neutralizeCsvFormula('   ')).toBe('   ')
    })

    test('a neutralized value is then quoted when it needs quoting', () => {
        expect(serializeCsvField('=HYPERLINK("x","y")')).toBe('"\'=HYPERLINK(""x"",""y"")"')
    })
})

describe('publication export document', () => {
    test('writes the stable header record', () => {
        expect(publicationCsvHeaders).toEqual([
            'id',
            'channel',
            'status',
            'scheduled_at',
            'published_at',
            'title',
            'body',
            'tags',
            'platform_url',
        ])
        expect(publicationCsvDocument([])).toBe(`${publicationCsvHeaders.join(',')}\r\n`)
    })

    test('writes ISO timestamps and empty cells for absent values', () => {
        const records = parseCsvRecords(
            publicationCsvDocument([
                publication({
                    publishedAt: Date.UTC(2026, 2, 2, 10, 30),
                    platformUrl: 'https://social.example/@postdot/1',
                }),
            ])
        )
        expect(records[1]).toEqual([
            'publication-1',
            'Main channel',
            'scheduled',
            '2026-02-01T09:00:00.000Z',
            '2026-03-02T10:30:00.000Z',
            'Friday collection',
            'Our new collection arrives on Friday.',
            'Product;Launch',
            'https://social.example/@postdot/1',
        ])
        const draft = parseCsvRecords(
            publicationCsvDocument([
                publication({
                    state: 'draft',
                    scheduledAt: null,
                    publishedAt: null,
                    title: null,
                    body: null,
                    tagNames: [],
                }),
            ])
        )
        expect(draft[1]).toEqual(['publication-1', 'Main channel', 'draft', '', '', '', '', '', ''])
    })

    test('keeps a comma, a quote, a newline and an emoji inside one cell', () => {
        const rows = parseCsvRecords(
            publicationCsvDocument([
                publication({
                    title: 'Draft, "reviewed"',
                    body: 'First line 🚀\nSecond line',
                }),
            ])
        )
        expect(rows[1]?.[5]).toBe('Draft, "reviewed"')
        expect(rows[1]?.[6]).toBe('First line 🚀\nSecond line')
    })

    test('cannot start a spreadsheet formula from any column', () => {
        const document = publicationCsvDocument([
            publication({
                id: '=1+1',
                channelName: '+SUM(A1)',
                state: 'draft',
                title: '-2+3',
                body: '@SUM(A1)',
                tagNames: ['=cmd'],
                platformUrl: '\t=1',
            }),
        ])
        const rows = parseCsvRecords(document)
        expect(rows[1]).toEqual([
            "'=1+1",
            "'+SUM(A1)",
            'draft',
            '2026-02-01T09:00:00.000Z',
            '',
            "'-2+3",
            "'@SUM(A1)",
            "'=cmd",
            "'\t=1",
        ])
    })

    test('neutralizes a body whose trigger follows a line feed', () => {
        const rows = parseCsvRecords(publicationCsvDocument([publication({ body: '\n=1+1' })]))
        expect(rows[1]?.[6]).toBe("'\n=1+1")
    })

    test('round-trips through the import parser without losing a cell', () => {
        const rows = [
            publication({ title: 'Comma, quote " and CRLF\r\ninside' }),
            publication({ id: 'publication-2', body: 'Plain body', tagNames: [] }),
        ]
        const records = parseCsvRecords(publicationCsvDocument(rows))
        expect(records).toHaveLength(rows.length + 1)
        expect(records[0]).toEqual([...publicationCsvHeaders])
        expect(records[1]?.[5]).toBe('Comma, quote " and CRLF\r\ninside')
        expect(records[2]?.[6]).toBe('Plain body')
    })
})

describe('import template', () => {
    test('uses the headers the importer resolves', () => {
        expect(postImportTemplateHeaders).toEqual(['text', 'channels', 'scheduled_at', 'title'])
        const records = parseCsvRecords(postImportTemplateDocument('Main channel'))
        expect(records).toHaveLength(2)
        expect(records[0]).toEqual(['text', 'channels', 'scheduled_at', 'title'])
        expect(records[1]).toEqual([
            'Our new collection arrives on Friday.',
            'Main channel',
            '',
            'Friday collection',
        ])
    })

    test('stays a draft, so downloading it can never schedule work', () => {
        const records = parseCsvRecords(postImportTemplateDocument('Main channel'))
        expect(records[1]?.[2]).toBe('')
    })

    test('passes the import validation as downloaded', () => {
        const csv = postImportTemplateDocument('Main channel')
        const validated = validateCsvImport({
            csv,
            channels: [{ id: 'channel-1', name: 'Main channel', state: 'active' }],
            now: Date.UTC(2026, 0, 1),
        })
        expect(validated.ok).toBe(true)
        if (!validated.ok) return
        expect(validated.rows).toHaveLength(1)
        const [row] = validated.rows
        expect(row === undefined || 'prepared' in row).toBe(true)
        if (row === undefined || !('prepared' in row)) return
        expect(row.prepared.title).toBe('Friday collection')
        expect(row.prepared.scheduledAt).toBeNull()
        expect(row.prepared.channels.map(channel => channel.id)).toEqual(['channel-1'])
    })

    test('leaves the channels cell empty when the project has no channel', () => {
        const records = parseCsvRecords(postImportTemplateDocument())
        expect(records[1]?.[1]).toBe('')
    })

    test('neutralizes a channel name that looks like a formula', () => {
        const records = parseCsvRecords(postImportTemplateDocument('=cmd'))
        expect(records[1]?.[1]).toBe("'=cmd")
    })
})
