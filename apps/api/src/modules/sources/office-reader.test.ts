import { describe, expect, it } from 'bun:test'
// cspell:words eocd fonttbl lolz OEBPS officedocument openxmlformats rootfile rootfiles wordprocessingml
import { deflateRawSync } from 'node:zlib'

import { projectSourceLimits } from '@postdot/core'

import { FileSourceError, readFileDocuments } from './file-reader'
import { extractOfficeDocument, OfficeReadError } from './office-reader'

/** Builds a valid, spec-compliant ZIP archive in memory from filename -> content pairs. */
function makeZip(
    entries: readonly {
        readonly name: string
        readonly data: Uint8Array | string
        readonly method?: 0 | 8
        readonly flags?: number
        readonly spoofUncompressedSize?: number
    }[]
): Uint8Array {
    const encoder = new TextEncoder()
    const localChunks: Uint8Array[] = []
    const centralChunks: Uint8Array[] = []
    let offset = 0

    for (const entry of entries) {
        const nameBytes = encoder.encode(entry.name)
        const raw = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data
        const method = entry.method ?? 8
        const compressed = method === 8 ? new Uint8Array(deflateRawSync(raw)) : raw
        const flags = entry.flags ?? 0
        const advertisedUncompressed = entry.spoofUncompressedSize ?? raw.byteLength

        const local = new Uint8Array(30 + nameBytes.byteLength)
        const lv = new DataView(local.buffer)
        lv.setUint32(0, 0x04034b50, true)
        lv.setUint16(4, 20, true)
        lv.setUint16(6, flags, true)
        lv.setUint16(8, method, true)
        lv.setUint32(18, compressed.byteLength, true)
        lv.setUint32(22, advertisedUncompressed, true)
        lv.setUint16(26, nameBytes.byteLength, true)
        local.set(nameBytes, 30)
        localChunks.push(local, compressed)

        const central = new Uint8Array(46 + nameBytes.byteLength)
        const cv = new DataView(central.buffer)
        cv.setUint32(0, 0x02014b50, true)
        cv.setUint16(4, 20, true)
        cv.setUint16(6, 20, true)
        cv.setUint16(8, flags, true)
        cv.setUint16(10, method, true)
        cv.setUint32(20, compressed.byteLength, true)
        cv.setUint32(24, advertisedUncompressed, true)
        cv.setUint16(28, nameBytes.byteLength, true)
        cv.setUint32(42, offset, true)
        central.set(nameBytes, 46)
        centralChunks.push(central)

        offset += local.byteLength + compressed.byteLength
    }

    const cdOffset = offset
    const cdSize = centralChunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
    const eocd = new Uint8Array(22)
    const ev = new DataView(eocd.buffer)
    ev.setUint32(0, 0x06054b50, true)
    ev.setUint16(8, entries.length, true)
    ev.setUint16(10, entries.length, true)
    ev.setUint32(12, cdSize, true)
    ev.setUint32(16, cdOffset, true)

    const total = cdOffset + cdSize + eocd.byteLength
    const out = new Uint8Array(total)
    let pos = 0
    for (const chunk of [...localChunks, ...centralChunks, eocd]) {
        out.set(chunk, pos)
        pos += chunk.byteLength
    }
    return out
}

describe('office-reader formats', () => {
    it('reads DOCX headings, paragraphs, tables, footnotes, and entities', () => {
        const docx = makeZip([
            {
                name: 'word/document.xml',
                data: `<?xml version="1.0" encoding="UTF-8"?>
                    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
                      <w:body>
                        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Release Plan</w:t></w:r></w:p>
                        <w:p><w:r><w:t>Launch &amp; rollout for Q1.</w:t></w:r></w:p>
                        <w:tbl>
                          <w:tr><w:tc><w:p><w:r><w:t>Channel</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Owner</w:t></w:r></w:p></w:tc></w:tr>
                          <w:tr><w:tc><w:p><w:r><w:t>Mastodon</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Lina</w:t></w:r></w:p></w:tc></w:tr>
                        </w:tbl>
                      </w:body>
                    </w:document>`,
            },
            {
                name: 'word/footnotes.xml',
                data: `<w:footnotes><w:footnote><w:p><w:r><w:t>Footnote: dates in UTC.</w:t></w:r></w:p></w:footnote></w:footnotes>`,
            },
            // Macros must never be read or executed.
            { name: 'word/vbaProject.bin', data: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]) },
        ])

        const result = extractOfficeDocument('docx', docx)
        expect(result.kind).toBe('text')
        if (result.kind === 'text') {
            expect(result.text).toContain('# Release Plan')
            expect(result.text).toContain('Launch & rollout for Q1.')
            expect(result.text).toContain('| Channel | Owner |')
            expect(result.text).toContain('| Mastodon | Lina |')
            expect(result.text).toContain('Footnote: dates in UTC.')
        }
    })

    it('reads XLSX multi-sheet workbooks with shared strings, inline strings, and sparse cells', () => {
        const xlsx = makeZip([
            {
                name: 'xl/workbook.xml',
                data: `<workbook><sheets>
                    <sheet name="Pricing" r:id="rId1"/>
                    <sheet name="Notes" r:id="rId2"/>
                </sheets></workbook>`,
            },
            {
                name: 'xl/_rels/workbook.xml.rels',
                data: `<Relationships>
                    <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
                    <Relationship Id="rId2" Target="worksheets/sheet2.xml"/>
                </Relationships>`,
            },
            {
                name: 'xl/sharedStrings.xml',
                data: `<sst><si><t>Plan</t></si><si><t>Price</t></si><si><t>Pro</t></si></sst>`,
            },
            {
                name: 'xl/worksheets/sheet1.xml',
                data: `<worksheet><sheetData>
                    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Active</t></is></c></row>
                    <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>29</v></c><c r="C2" t="b"><v>1</v></c></row>
                </sheetData></worksheet>`,
            },
            {
                name: 'xl/worksheets/sheet2.xml',
                data: `<worksheet><sheetData>
                    <row r="1"><c r="A1" t="inlineStr"><is><t>Region</t></is></c><c r="C1" t="inlineStr"><is><t>EU</t></is></c></row>
                </sheetData></worksheet>`,
            },
        ])

        const result = extractOfficeDocument('xlsx', xlsx)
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
            {
                name: 'ppt/slides/slide10.xml',
                data: `<p:sld><a:p><a:r><a:t>Closing</a:t></a:r></a:p></p:sld>`,
            },
            {
                name: 'ppt/slides/slide1.xml',
                data: `<p:sld><a:p><a:r><a:t>Welcome</a:t></a:r></a:p></p:sld>`,
            },
            {
                name: 'ppt/notesSlides/notesSlide1.xml',
                data: `<p:notes><a:p><a:r><a:t>Greet the team</a:t></a:r></a:p></p:notes>`,
            },
            {
                name: 'ppt/slides/slide2.xml',
                data: `<p:sld><a:p><a:r><a:t>Agenda</a:t></a:r></a:p></p:sld>`,
            },
        ])

        const result = extractOfficeDocument('pptx', pptx)
        expect(result.kind).toBe('text')
        if (result.kind === 'text') {
            const idx1 = result.text.indexOf('## Slide 1')
            const idx2 = result.text.indexOf('## Slide 2')
            const idx10 = result.text.indexOf('## Slide 10')
            expect(idx1).toBeGreaterThanOrEqual(0)
            expect(idx2).toBeGreaterThan(idx1)
            expect(idx10).toBeGreaterThan(idx2)
            expect(result.text).toContain('Greet the team')
        }
    })

    it('reads ODT, ODS, and ODP OpenDocument files', () => {
        const odt = makeZip([
            {
                name: 'content.xml',
                data: `<office:document-content><office:body><office:text>
                    <text:h text:outline-level="2">Handbook</text:h>
                    <text:p>Write clearly<text:s text:c="2"/>and briefly.</text:p>
                    <table:table><table:table-row><table:table-cell><text:p>Key</text:p></table:table-cell><table:table-cell><text:p>Value</text:p></table:table-cell></table:table-row></table:table>
                </office:text></office:body></office:document-content>`,
            },
        ])
        const odtRes = extractOfficeDocument('odt', odt)
        expect(odtRes.kind).toBe('text')
        if (odtRes.kind === 'text') {
            expect(odtRes.text).toContain('## Handbook')
            expect(odtRes.text).toContain('Write clearly  and briefly.')
            expect(odtRes.text).toContain('| Key | Value |')
        }

        const ods = makeZip([
            {
                name: 'content.xml',
                data: `<office:document-content><office:body><office:spreadsheet>
                    <table:table table:name="Budget">
                        <table:table-row>
                            <table:table-cell><text:p>Item</text:p></table:table-cell>
                            <table:table-cell><text:p>Cost</text:p></table:table-cell>
                            <table:table-cell table:number-columns-repeated="1000000"/>
                        </table:table-row>
                        <table:table-row>
                            <table:table-cell><text:p>Hosting</text:p></table:table-cell>
                            <table:table-cell><text:p>12</text:p></table:table-cell>
                        </table:table-row>
                        <table:table-row table:number-rows-repeated="1000000"><table:table-cell/></table:table-row>
                    </table:table>
                </office:spreadsheet></office:body></office:document-content>`,
            },
        ])
        const odsRes = extractOfficeDocument('ods', ods)
        expect(odsRes).toEqual({
            kind: 'sheets',
            sheets: [{ title: 'Budget', rows: ['Item\tCost', 'Hosting\t12'] }],
        })

        const odp = makeZip([
            {
                name: 'content.xml',
                data: `<office:document-content><office:body><office:presentation>
                    <draw:page draw:name="Intro"><draw:frame><draw:text-box><text:p>Quarterly review</text:p></draw:text-box></draw:frame></draw:page>
                </office:presentation></office:body></office:document-content>`,
            },
        ])
        const odpRes = extractOfficeDocument('odp', odp)
        expect(odpRes.kind).toBe('text')
        if (odpRes.kind === 'text') {
            expect(odpRes.text).toContain('## Intro')
            expect(odpRes.text).toContain('Quarterly review')
        }
    })

    it('reads EPUB in spine order, HTML without scripts/styles, and RTF with escapes', () => {
        const epub = makeZip([
            {
                name: 'META-INF/container.xml',
                data: `<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`,
            },
            {
                name: 'OEBPS/content.opf',
                data: `<package>
                    <manifest>
                        <item id="ch1" href="ch1.xhtml"/>
                        <item id="ch2" href="ch2.xhtml"/>
                    </manifest>
                    <spine><itemref idref="ch1"/><itemref idref="ch2"/></spine>
                </package>`,
            },
            {
                name: 'OEBPS/ch1.xhtml',
                data: `<html><body><h1>Chapter One</h1><p>First chapter.</p></body></html>`,
            },
            {
                name: 'OEBPS/ch2.xhtml',
                data: `<html><body><h1>Chapter Two</h1><p>Second chapter.</p></body></html>`,
            },
        ])
        const epubRes = extractOfficeDocument('epub', epub)
        expect(epubRes.kind).toBe('text')
        if (epubRes.kind === 'text') {
            expect(epubRes.text).toContain('# Chapter One')
            expect(epubRes.text).toContain('Second chapter.')
            expect(epubRes.text.indexOf('Chapter One')).toBeLessThan(
                epubRes.text.indexOf('Chapter Two')
            )
        }

        const htmlBytes = new TextEncoder().encode(
            `<!doctype html><html><head><title>Ignored</title><style>body{color:red}</style></head>
            <body><script>alert("xss")</script><h1>Guide</h1><ul><li>Alpha &mdash; Beta</li></ul></body></html>`
        )
        const htmlRes = extractOfficeDocument('html', htmlBytes)
        expect(htmlRes.kind).toBe('text')
        if (htmlRes.kind === 'text') {
            expect(htmlRes.text).toContain('# Guide')
            expect(htmlRes.text).toContain('- Alpha \u2014 Beta')
            expect(htmlRes.text).not.toContain('alert')
            expect(htmlRes.text).not.toContain('color:red')
        }

        const rtfBytes = new TextEncoder().encode(
            `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}{\\*\\generator Secret;}Caf\\'e9\\par Hello\\tab world\\u8212?done}`
        )
        const rtfRes = extractOfficeDocument('rtf', rtfBytes)
        expect(rtfRes.kind).toBe('text')
        if (rtfRes.kind === 'text') {
            expect(rtfRes.text).toContain('Caf\u00e9')
            expect(rtfRes.text).toContain('Hello\tworld\u2014done')
            expect(rtfRes.text).not.toContain('Arial')
            expect(rtfRes.text).not.toContain('Secret')
        }
    })
})

describe('hostile files and isolated worker integration', () => {
    it('rejects zip bombs (including spoofed uncompressed size headers)', () => {
        const bombData = 'A'.repeat(200_000)
        const zipBomb = makeZip([{ name: 'word/document.xml', data: bombData, method: 8 }])
        expect(() => extractOfficeDocument('docx', zipBomb)).toThrow(OfficeReadError)

        // Spoof uncompressedSize as 100 bytes in the header: inflateRawSync still detects ratio bomb.
        const spoofed = makeZip([
            { name: 'word/document.xml', data: bombData, method: 8, spoofUncompressedSize: 100 },
        ])
        expect(() => extractOfficeDocument('docx', spoofed)).toThrow(OfficeReadError)
    })

    it('rejects encrypted archives and archives with too many entries', () => {
        const encrypted = makeZip([{ name: 'word/document.xml', data: '<w:document/>', flags: 1 }])
        expect(() => extractOfficeDocument('docx', encrypted)).toThrow('Encrypted')

        const manyEntries = Array.from({ length: 1_005 }, (_, i) => ({
            name: `file-${i}.xml`,
            data: 'x',
            method: 0 as const,
        }))
        const crowded = makeZip(manyEntries)
        expect(() => extractOfficeDocument('docx', crowded)).toThrow('too many entries')
    })

    it('ignores XML billion-laughs DTD entity declarations without expanding them', () => {
        const billionLaughs = makeZip([
            {
                name: 'word/document.xml',
                data: `<?xml version="1.0"?>
                    <!DOCTYPE lolz [
                      <!ENTITY lol "lol">
                      <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
                      <!ENTITY lol9 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
                    ]>
                    <w:document><w:body><w:p><w:r><w:t>Safe &lol9; text</w:t></w:r></w:p></w:body></w:document>`,
            },
        ])
        const result = extractOfficeDocument('docx', billionLaughs)
        expect(result.kind).toBe('text')
        if (result.kind === 'text') {
            expect(result.text).toBe('Safe &lol9; text')
        }
    })

    it('runs DOCX and XLSX through the isolated worker via readFileDocuments and preserves errors', async () => {
        const docx = makeZip([
            {
                name: 'word/document.xml',
                data: `<w:document><w:body><w:p><w:r><w:t>Worker isolated text</w:t></w:r></w:p></w:body></w:document>`,
            },
        ])
        const read = await readFileDocuments(
            'brief.docx',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            docx,
            projectSourceLimits,
            { path: 'brief.docx', title: 'brief.docx' }
        )
        expect(read.partial).toBe(false)
        expect(read.documents).toHaveLength(1)
        expect(read.documents[0]!.body).toContain('Worker isolated text')

        const zipBomb = makeZip([
            { name: 'word/document.xml', data: 'A'.repeat(200_000), method: 8 },
        ])
        let caught: unknown
        try {
            await readFileDocuments(
                'bomb.docx',
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                zipBomb,
                projectSourceLimits,
                { path: 'bomb.docx', title: 'bomb.docx' }
            )
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(FileSourceError)
        expect((caught as FileSourceError).code).toBe('too_large')
    })

    it('parses 40k unclosed XML tags in linear time without quadratic slowdown', () => {
        const hostile = `<w:document><w:body>${'<w:p>'.repeat(40_000)}<w:p><w:r><w:t>ok</w:t></w:r></w:p></w:body></w:document>`
        const docx = makeZip([{ name: 'word/document.xml', data: hostile, method: 0 }])
        const started = Date.now()
        const result = extractOfficeDocument('docx', docx)
        const elapsed = Date.now() - started
        expect(elapsed).toBeLessThan(1_000)
        expect(result.kind).toBe('text')
    })

    it('rejects duplicate ZIP entry names and stored entries with spoofed uncompressed size', () => {
        const dup = makeZip([
            {
                name: 'word/document.xml',
                data: '<w:document><w:p><w:r><w:t>First</w:t></w:r></w:p></w:document>',
            },
            {
                name: 'word/document.xml',
                data: '<w:document><w:p><w:r><w:t>Second</w:t></w:r></w:p></w:document>',
            },
        ])
        expect(() => extractOfficeDocument('docx', dup)).toThrow('duplicate')

        const spoofedStored = makeZip([
            {
                name: 'word/document.xml',
                data: '<w:document><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:document>',
                method: 0,
                spoofUncompressedSize: 10,
            },
        ])
        expect(() => extractOfficeDocument('docx', spoofedStored)).toThrow(OfficeReadError)
    })

    it('clamps XLSX shared-string amplification and discards unclosed HTML scripts', () => {
        const bigString = 'X'.repeat(50_000)
        const rowCells = Array.from(
            { length: 10 },
            (_, c) => `<c r="${String.fromCharCode(65 + c)}1" t="s"><v>0</v></c>`
        ).join('')
        const rows = Array.from(
            { length: 20 },
            (_, r) => `<row r="${r + 1}">${rowCells}</row>`
        ).join('')
        const xlsx = makeZip([
            {
                name: 'xl/workbook.xml',
                data: '<workbook><sheets><sheet name="Big" r:id="rId1"/></sheets></workbook>',
            },
            {
                name: 'xl/_rels/workbook.xml.rels',
                data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
            },
            { name: 'xl/sharedStrings.xml', data: `<sst><si><t>${bigString}</t></si></sst>` },
            {
                name: 'xl/worksheets/sheet1.xml',
                data: `<worksheet><sheetData>${rows}</sheetData></worksheet>`,
            },
        ])
        const sheetRes = extractOfficeDocument('xlsx', xlsx)
        expect(sheetRes.kind).toBe('sheets')
        if (sheetRes.kind === 'sheets') {
            const totalChars = sheetRes.sheets.reduce(
                (sum, s) => sum + s.rows.reduce((rSum, row) => rSum + row.length, 0),
                0
            )
            expect(totalChars).toBeLessThanOrEqual(4_000_000)
        }

        const unclosedScript = new TextEncoder().encode(
            '<html><body><p>Before</p><script>alert("never closed")</body></html>'
        )
        const htmlRes = extractOfficeDocument('html', unclosedScript)
        expect(htmlRes.kind).toBe('text')
        if (htmlRes.kind === 'text') {
            expect(htmlRes.text).toBe('Before')
            expect(htmlRes.text).not.toContain('alert')
        }
    })

    it('rejects deeply nested RTF and skips \\binN binary payloads inside skipped groups', () => {
        const deepRtf = new TextEncoder().encode(`{\\rtf1${'{'.repeat(400)}hi${'}'.repeat(400)}}`)
        expect(() => extractOfficeDocument('rtf', deepRtf)).toThrow('nesting')

        // Inside {\pict \bin5 }}}}} , the 5 closing braces are binary data and must not break group confinement.
        const binRtf = new TextEncoder().encode('{\\rtf1 Visible {\\pict\\bin5 }}}}}hidden} after}')
        const res = extractOfficeDocument('rtf', binRtf)
        expect(res.kind).toBe('text')
        if (res.kind === 'text') {
            expect(res.text).toContain('Visible')
            expect(res.text).toContain('after')
            expect(res.text).not.toContain('hidden')
        }
    })

    it('handles malformed percent-encoding and fragments in EPUB manifest hrefs', () => {
        const epub = makeZip([
            {
                name: 'META-INF/container.xml',
                data: '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
            },
            {
                name: 'OEBPS/content.opf',
                data: `<package>
                    <manifest>
                        <item id="bad" href="cover%ZZ.png"/>
                        <item id="ch1" href="ch1.xhtml#intro"/>
                    </manifest>
                    <spine><itemref idref="ch1"/></spine>
                </package>`,
            },
            { name: 'OEBPS/ch1.xhtml', data: '<html><body><h1>Recovered</h1></body></html>' },
        ])
        const res = extractOfficeDocument('epub', epub)
        expect(res.kind).toBe('text')
        if (res.kind === 'text') expect(res.text).toContain('# Recovered')
    })
})
