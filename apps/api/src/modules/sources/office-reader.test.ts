import { describe, expect, it } from 'bun:test'
// cspell:words eocd fonttbl lolz OEBPS officedocument openxmlformats rootfile rootfiles wordprocessingml
import { deflateRawSync } from 'node:zlib'

import { projectSourceLimits } from '@postdot/core'

import { FileSourceError, readFileDocuments } from './file-reader'
import {
    extractOfficeDocument,
    OfficeReadError,
    type OfficeExtractionResult,
} from './office-reader'

const extract = extractOfficeDocument
type ZipEntry = {
    name: string
    data: Uint8Array | string
    method?: 0 | 8
    flags?: number
    spoof?: number
}
const e = (name: string, data: string | Uint8Array, opts: Partial<ZipEntry> = {}): ZipEntry => ({
    name,
    data,
    ...opts,
})
const encoder = new TextEncoder()

function makeZip(entries: readonly ZipEntry[]): Uint8Array {
    const locals: Uint8Array[] = []
    const centrals: Uint8Array[] = []
    let offset = 0
    for (const entry of entries) {
        const nameBytes = encoder.encode(entry.name)
        const raw = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data
        const method = entry.method ?? 8
        const data = method === 8 ? new Uint8Array(deflateRawSync(raw)) : raw
        const flags = entry.flags ?? 0
        const size = entry.spoof ?? raw.byteLength
        const local = new Uint8Array(30 + nameBytes.byteLength)
        const lv = new DataView(local.buffer)
        lv.setUint32(0, 0x04034b50, true)
        lv.setUint16(4, 20, true)
        lv.setUint16(6, flags, true)
        lv.setUint16(8, method, true)
        lv.setUint32(18, data.byteLength, true)
        lv.setUint32(22, size, true)
        lv.setUint16(26, nameBytes.byteLength, true)
        local.set(nameBytes, 30)
        locals.push(local, data)
        const central = new Uint8Array(46 + nameBytes.byteLength)
        const cv = new DataView(central.buffer)
        cv.setUint32(0, 0x02014b50, true)
        cv.setUint16(4, 20, true)
        cv.setUint16(6, 20, true)
        cv.setUint16(8, flags, true)
        cv.setUint16(10, method, true)
        cv.setUint32(20, data.byteLength, true)
        cv.setUint32(24, size, true)
        cv.setUint16(28, nameBytes.byteLength, true)
        cv.setUint32(42, offset, true)
        central.set(nameBytes, 46)
        centrals.push(central)
        offset += local.byteLength + data.byteLength
    }
    const cdSize = centrals.reduce((sum, chunk) => sum + chunk.byteLength, 0)
    const eocd = new Uint8Array(22)
    const ev = new DataView(eocd.buffer)
    ev.setUint32(0, 0x06054b50, true)
    ev.setUint16(8, entries.length, true)
    ev.setUint16(10, entries.length, true)
    ev.setUint32(12, cdSize, true)
    ev.setUint32(16, offset, true)
    const out = new Uint8Array(offset + cdSize + 22)
    let pos = 0
    for (const chunk of [...locals, ...centrals, eocd]) {
        out.set(chunk, pos)
        pos += chunk.byteLength
    }
    return out
}

const textOf = (result: OfficeExtractionResult): string => {
    expect(result.kind).toBe('text')
    return (result as { kind: 'text'; text: string }).text
}

describe('office-reader formats', () => {
    it('reads DOCX headings, paragraphs, tables, footnotes, and entities', () => {
        const docx = makeZip([
            e(
                'word/document.xml',
                `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Release Plan</w:t></w:r></w:p><w:p><w:r><w:t>Launch &amp; rollout for Q1.</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Channel</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Owner</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>Mastodon</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Lina</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`
            ),
            e(
                'word/footnotes.xml',
                `<w:footnotes><w:footnote><w:p><w:r><w:t>Footnote: dates in UTC.</w:t></w:r></w:p></w:footnote></w:footnotes>`
            ),
            // Macros must never be read or executed.
            e('word/vbaProject.bin', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])),
        ])
        const text = textOf(extract('docx', docx))
        expect(text).toContain('# Release Plan')
        expect(text).toContain('Launch & rollout for Q1.')
        expect(text).toContain('| Channel | Owner |')
        expect(text).toContain('| Mastodon | Lina |')
        expect(text).toContain('Footnote: dates in UTC.')
    })

    it('reads XLSX multi-sheet workbooks with shared strings, inline strings, and sparse cells', () => {
        const xlsx = makeZip([
            e(
                'xl/workbook.xml',
                `<workbook><sheets><sheet name="Pricing" r:id="rId1"/><sheet name="Notes" r:id="rId2"/></sheets></workbook>`
            ),
            e(
                'xl/_rels/workbook.xml.rels',
                `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>`
            ),
            e(
                'xl/sharedStrings.xml',
                `<sst><si><t>Plan</t></si><si><t>Price</t></si><si><t>Pro</t></si></sst>`
            ),
            e(
                'xl/worksheets/sheet1.xml',
                `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Active</t></is></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>29</v></c><c r="C2" t="b"><v>1</v></c></row></sheetData></worksheet>`
            ),
            e(
                'xl/worksheets/sheet2.xml',
                `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Region</t></is></c><c r="C1" t="inlineStr"><is><t>EU</t></is></c></row></sheetData></worksheet>`
            ),
        ])
        const result = extract('xlsx', xlsx)
        expect(result.kind).toBe('sheets')
        if (result.kind === 'sheets') {
            expect(result.sheets).toEqual([
                { title: 'Pricing', rows: ['Plan\tPrice\tActive', 'Pro\t29\tTRUE'] },
                { title: 'Notes', rows: ['Region\t\tEU'] },
            ])
        }
    })

    it('reads PPTX slides in numeric order with speaker notes', () => {
        const pptx = makeZip([
            e('ppt/slides/slide10.xml', `<p:sld><a:p><a:r><a:t>Closing</a:t></a:r></a:p></p:sld>`),
            e('ppt/slides/slide1.xml', `<p:sld><a:p><a:r><a:t>Welcome</a:t></a:r></a:p></p:sld>`),
            e(
                'ppt/notesSlides/notesSlide1.xml',
                `<p:notes><a:p><a:r><a:t>Greet the team</a:t></a:r></a:p></p:notes>`
            ),
            e('ppt/slides/slide2.xml', `<p:sld><a:p><a:r><a:t>Agenda</a:t></a:r></a:p></p:sld>`),
        ])
        const text = textOf(extract('pptx', pptx))
        const idx1 = text.indexOf('## Slide 1')
        const idx2 = text.indexOf('## Slide 2')
        const idx10 = text.indexOf('## Slide 10')
        expect(idx1).toBeGreaterThanOrEqual(0)
        expect(idx2).toBeGreaterThan(idx1)
        expect(idx10).toBeGreaterThan(idx2)
        expect(text).toContain('Greet the team')
    })

    it('reads ODT, ODS, and ODP OpenDocument files', () => {
        const odt = makeZip([
            e(
                'content.xml',
                `<office:document-content><office:body><office:text><text:h text:outline-level="2">Handbook</text:h><text:p>Write clearly<text:s text:c="2"/>and briefly.</text:p><table:table><table:table-row><table:table-cell><text:p>Key</text:p></table:table-cell><table:table-cell><text:p>Value</text:p></table:table-cell></table:table-row></table:table></office:text></office:body></office:document-content>`
            ),
        ])
        const odtText = textOf(extract('odt', odt))
        expect(odtText).toContain('## Handbook')
        expect(odtText).toContain('Write clearly  and briefly.')
        expect(odtText).toContain('| Key | Value |')

        const ods = makeZip([
            e(
                'content.xml',
                `<office:document-content><office:body><office:spreadsheet><table:table table:name="Budget"><table:table-row><table:table-cell><text:p>Item</text:p></table:table-cell><table:table-cell><text:p>Cost</text:p></table:table-cell><table:table-cell table:number-columns-repeated="1000000"/></table:table-row><table:table-row><table:table-cell><text:p>Hosting</text:p></table:table-cell><table:table-cell><text:p>12</text:p></table:table-cell></table:table-row><table:table-row table:number-rows-repeated="1000000"><table:table-cell/></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>`
            ),
        ])
        expect(extract('ods', ods)).toEqual({
            kind: 'sheets',
            sheets: [{ title: 'Budget', rows: ['Item\tCost', 'Hosting\t12'] }],
        })

        const odp = makeZip([
            e(
                'content.xml',
                `<office:document-content><office:body><office:presentation><draw:page draw:name="Intro"><draw:frame><draw:text-box><text:p>Quarterly review</text:p></draw:text-box></draw:frame></draw:page></office:presentation></office:body></office:document-content>`
            ),
        ])
        const odpText = textOf(extract('odp', odp))
        expect(odpText).toContain('## Intro')
        expect(odpText).toContain('Quarterly review')
    })

    it('reads EPUB in spine order, HTML without scripts/styles, and RTF with escapes', () => {
        const epub = makeZip([
            e(
                'META-INF/container.xml',
                `<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`
            ),
            e(
                'OEBPS/content.opf',
                `<package><manifest><item id="ch1" href="ch1.xhtml"/><item id="ch2" href="ch2.xhtml"/></manifest><spine><itemref idref="ch1"/><itemref idref="ch2"/></spine></package>`
            ),
            e(
                'OEBPS/ch1.xhtml',
                `<html><body><h1>Chapter One</h1><p>First chapter.</p></body></html>`
            ),
            e(
                'OEBPS/ch2.xhtml',
                `<html><body><h1>Chapter Two</h1><p>Second chapter.</p></body></html>`
            ),
        ])
        const epubText = textOf(extract('epub', epub))
        expect(epubText).toContain('# Chapter One')
        expect(epubText).toContain('Second chapter.')
        expect(epubText.indexOf('Chapter One')).toBeLessThan(epubText.indexOf('Chapter Two'))

        const htmlBytes = encoder.encode(
            `<!doctype html><html><head><title>Ignored</title><style>body{color:red}</style></head><body><script>alert("xss")</script><h1>Guide</h1><ul><li>Alpha &mdash; Beta</li></ul></body></html>`
        )
        const htmlText = textOf(extract('html', htmlBytes))
        expect(htmlText).toContain('# Guide')
        expect(htmlText).toContain('- Alpha \u2014 Beta')
        expect(htmlText).not.toContain('alert')
        expect(htmlText).not.toContain('color:red')

        const rtfBytes = encoder.encode(
            `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}{\\*\\generator Secret;}Caf\\'e9\\par Hello\\tab world\\u8212?done}`
        )
        const rtfText = textOf(extract('rtf', rtfBytes))
        expect(rtfText).toContain('Caf\u00e9')
        expect(rtfText).toContain('Hello\tworld\u2014done')
        expect(rtfText).not.toContain('Arial')
        expect(rtfText).not.toContain('Secret')
    })
})

describe('hostile files and isolated worker integration', () => {
    const bombZip = () => makeZip([e('word/document.xml', 'A'.repeat(200_000))])

    it('rejects zip bombs (including spoofed uncompressed size headers)', () => {
        expect(() => extract('docx', bombZip())).toThrow(OfficeReadError)
        const spoofed = makeZip([e('word/document.xml', 'A'.repeat(200_000), { spoof: 100 })])
        expect(() => extract('docx', spoofed)).toThrow(OfficeReadError)
    })

    it('rejects encrypted archives and archives with too many entries', () => {
        const encrypted = makeZip([e('word/document.xml', '<w:document/>', { flags: 1 })])
        expect(() => extract('docx', encrypted)).toThrow('Encrypted')
        const manyEntries = Array.from({ length: 1_005 }, (_, i) =>
            e(`file-${i}.xml`, 'x', { method: 0 })
        )
        expect(() => extract('docx', makeZip(manyEntries))).toThrow('too many entries')
    })

    it('ignores XML billion-laughs DTD entity declarations without expanding them', () => {
        const billionLaughs = makeZip([
            e(
                'word/document.xml',
                `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;"><!ENTITY lol9 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">]><w:document><w:body><w:p><w:r><w:t>Safe &lol9; text</w:t></w:r></w:p></w:body></w:document>`
            ),
        ])
        expect(textOf(extract('docx', billionLaughs))).toBe('Safe &lol9; text')
    })

    it('runs DOCX and XLSX through the isolated worker via readFileDocuments and preserves errors', async () => {
        const docx = makeZip([
            e(
                'word/document.xml',
                `<w:document><w:body><w:p><w:r><w:t>Worker isolated text</w:t></w:r></w:p></w:body></w:document>`
            ),
        ])
        const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        const viaWorker = (name: string, bytes: Uint8Array) =>
            readFileDocuments(name, mime, bytes, projectSourceLimits, { path: name, title: name })
        const read = await viaWorker('brief.docx', docx)
        expect(read.partial).toBe(false)
        expect(read.documents).toHaveLength(1)
        expect(read.documents[0]!.body).toContain('Worker isolated text')
        let caught: unknown
        try {
            await viaWorker('bomb.docx', bombZip())
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(FileSourceError)
        expect((caught as FileSourceError).code).toBe('too_large')
    })

    it('parses 40k unclosed XML tags in linear time without quadratic slowdown', () => {
        const hostile = `<w:document><w:body>${'<w:p>'.repeat(40_000)}<w:p><w:r><w:t>ok</w:t></w:r></w:p></w:body></w:document>`
        const docx = makeZip([e('word/document.xml', hostile, { method: 0 })])
        const started = Date.now()
        const result = extract('docx', docx)
        expect(Date.now() - started).toBeLessThan(1_000)
        expect(result.kind).toBe('text')
    })

    it('rejects duplicate ZIP entry names and stored entries with spoofed uncompressed size', () => {
        const dup = makeZip(
            ['First', 'Second'].map(t =>
                e(
                    'word/document.xml',
                    `<w:document><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:document>`
                )
            )
        )
        expect(() => extract('docx', dup)).toThrow('duplicate')
        const spoofedStored = makeZip([
            e(
                'word/document.xml',
                '<w:document><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:document>',
                { method: 0, spoof: 10 }
            ),
        ])
        expect(() => extract('docx', spoofedStored)).toThrow(OfficeReadError)
    })

    it('clamps XLSX shared-string amplification and discards unclosed HTML scripts', () => {
        const rowCells = Array.from(
            { length: 10 },
            (_, c) => `<c r="${String.fromCharCode(65 + c)}1" t="s"><v>0</v></c>`
        ).join('')
        const rows = Array.from(
            { length: 20 },
            (_, r) => `<row r="${r + 1}">${rowCells}</row>`
        ).join('')
        const xlsx = makeZip([
            e(
                'xl/workbook.xml',
                '<workbook><sheets><sheet name="Big" r:id="rId1"/></sheets></workbook>'
            ),
            e(
                'xl/_rels/workbook.xml.rels',
                '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'
            ),
            e('xl/sharedStrings.xml', `<sst><si><t>${'X'.repeat(50_000)}</t></si></sst>`),
            e('xl/worksheets/sheet1.xml', `<worksheet><sheetData>${rows}</sheetData></worksheet>`),
        ])
        const sheetRes = extract('xlsx', xlsx)
        expect(sheetRes.kind).toBe('sheets')
        if (sheetRes.kind === 'sheets') {
            const totalChars = sheetRes.sheets.reduce(
                (sum, s) => sum + s.rows.reduce((rSum, row) => rSum + row.length, 0),
                0
            )
            expect(totalChars).toBeLessThanOrEqual(4_000_000)
        }
        const unclosedScript = encoder.encode(
            '<html><body><p>Before</p><script>alert("never closed")</body></html>'
        )
        const htmlText = textOf(extract('html', unclosedScript))
        expect(htmlText).toBe('Before')
        expect(htmlText).not.toContain('alert')
    })

    it('rejects deeply nested RTF and skips \\binN binary payloads inside skipped groups', () => {
        const deepRtf = encoder.encode(`{\\rtf1${'{'.repeat(400)}hi${'}'.repeat(400)}}`)
        expect(() => extract('rtf', deepRtf)).toThrow('nesting')
        const binRtf = encoder.encode('{\\rtf1 Visible {\\pict\\bin5 }}}}}hidden} after}')
        const text = textOf(extract('rtf', binRtf))
        expect(text).toContain('Visible')
        expect(text).toContain('after')
        expect(text).not.toContain('hidden')
    })

    it('handles malformed percent-encoding and fragments in EPUB manifest hrefs', () => {
        const epub = makeZip([
            e(
                'META-INF/container.xml',
                '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'
            ),
            e(
                'OEBPS/content.opf',
                `<package><manifest><item id="bad" href="cover%ZZ.png"/><item id="ch1" href="ch1.xhtml#intro"/></manifest><spine><itemref idref="ch1"/></spine></package>`
            ),
            e('OEBPS/ch1.xhtml', '<html><body><h1>Recovered</h1></body></html>'),
        ])
        expect(textOf(extract('epub', epub))).toContain('# Recovered')
    })

    it('resets XLSX column index per row when cell r attributes are omitted and prefers exact qualified attribute matches', () => {
        const rows = Array.from(
            { length: 100 },
            (_, i) =>
                `<row><c t="inlineStr"><is><t>r${i}c0</t></is></c><c t="inlineStr"><is><t>r${i}c1</t></is></c><c t="inlineStr"><is><t>r${i}c2</t></is></c></row>`
        ).join('')
        const xlsx = makeZip([
            e(
                'xl/workbook.xml',
                '<workbook><sheets><sheet name="NoRef" id="999" r:id="rIdCustom"/></sheets></workbook>'
            ),
            e(
                'xl/_rels/workbook.xml.rels',
                '<Relationships><Relationship Id="rIdCustom" Target="worksheets/custom.xml"/></Relationships>'
            ),
            e('xl/worksheets/custom.xml', `<worksheet><sheetData>${rows}</sheetData></worksheet>`),
        ])
        const res = extract('xlsx', xlsx)
        expect(res.kind).toBe('sheets')
        if (res.kind === 'sheets') {
            expect(res.sheets).toHaveLength(1)
            expect(res.sheets[0]!.rows).toHaveLength(100)
            expect(res.sheets[0]!.rows[0]).toBe('r0c0\tr0c1\tr0c2')
            expect(res.sheets[0]!.rows[1]).toBe('r1c0\tr1c1\tr1c2')
            expect(res.sheets[0]!.rows[99]).toBe('r99c0\tr99c1\tr99c2')
        }
    })
})
