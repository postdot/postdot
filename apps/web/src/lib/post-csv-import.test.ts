import { describe, expect, it } from 'bun:test'

import { buildCsvTemplate } from './post-csv-import'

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
