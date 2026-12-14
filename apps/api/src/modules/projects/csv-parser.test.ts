import { describe, expect, it } from 'bun:test'

import { normalizeCsvHeader, parseCsvRecords } from './csv-parser'

describe('CSV parser', () => {
    it('reads LF and CRLF rows and quoted commas', () => {
        expect(parseCsvRecords('a,b\r\n"c,d",e\nf,g')).toEqual([
            ['a', 'b'],
            ['c,d', 'e'],
            ['f', 'g'],
        ])
    })

    it('reads embedded newlines and escaped quotes inside quoted fields', () => {
        expect(parseCsvRecords('text,note\n"line one\nline ""two""",plain')).toEqual([
            ['text', 'note'],
            ['line one\nline "two"', 'plain'],
        ])
        expect(parseCsvRecords('"a\r\nb",c')).toEqual([['a\r\nb', 'c']])
    })

    it('strips a UTF-8 byte order mark and ignores blank lines', () => {
        expect(parseCsvRecords('\uFEFFText,Channels\n\nHello,Main\n\n')).toEqual([
            ['Text', 'Channels'],
            ['Hello', 'Main'],
        ])
        expect(parseCsvRecords('')).toEqual([])
    })

    it('keeps a trailing empty field and tolerates spaces after a closing quote', () => {
        expect(parseCsvRecords('a,b,\n"x" ,y')).toEqual([
            ['a', 'b', ''],
            ['x', 'y'],
        ])
    })

    it('rejects an unterminated quote and junk after a closing quote', () => {
        expect(() => parseCsvRecords('"open')).toThrow('Unterminated quoted field')
        expect(() => parseCsvRecords('"x"junk')).toThrow('after a closing quote')
    })

    it('normalizes headers for case-insensitive matching', () => {
        expect(normalizeCsvHeader('  Scheduled_At ')).toBe('scheduled_at')
        expect(normalizeCsvHeader('\uFEFFTEXT')).toBe('text')
    })
})
