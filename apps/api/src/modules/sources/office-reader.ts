// cspell:words colorschememapping colortbl deltext emdash endash eocd fldinst fonttbl footerf footerl footerr headerf headerl headerr latentstyles ldblquote listoverridetable listtable lquote Overskrift pstyle rdblquote revtbl rootfile rquote rsidtbl sheetdata themedata xmlnstbl
import { inflateRawSync } from 'node:zlib'

/** Zero-dependency readers for DOCX, XLSX, PPTX, ODT, ODS, ODP, EPUB, HTML, and RTF; ZIP entries are size/ratio/path checked and XML never expands DTD entities. */
export type OfficeExtractionResult =
    | { readonly kind: 'text'; readonly text: string }
    | {
          readonly kind: 'sheets'
          readonly sheets: readonly { readonly title: string; readonly rows: readonly string[] }[]
      }

export class OfficeReadError extends Error {
    constructor(
        readonly code: 'unreadable' | 'empty' | 'too_large',
        message: string
    ) {
        super(message)
        this.name = 'OfficeReadError'
    }
}

const MAX_ENTRIES = 1_000,
    MAX_COLS = 256,
    MAX_DEPTH = 256,
    MAX_RATIO = 100
const MAX_ENTRY_BYTES = 20 * 1024 * 1024,
    MAX_TOTAL_BYTES = 64 * 1024 * 1024
const MAX_CHARS = 4_000_000,
    MAX_CELLS = 500_000,
    MAX_ROWS = 50_000,
    RATIO_MIN = 64 * 1024
function bad(message: string): never {
    throw new OfficeReadError('unreadable', message)
}
function big(message: string): never {
    throw new OfficeReadError('too_large', message)
}
const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8)
const u32 = (b: Uint8Array, o: number) =>
    (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0
const clampInt = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const clampText = (text: string) => (text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text)

const checkRatio = (raw: number, comp: number) => {
    if (raw >= RATIO_MIN && (comp === 0 || raw / comp > MAX_RATIO))
        big('This document has an unsafe compression ratio and cannot be read.')
}

interface ZipEntryMeta {
    readonly name: string
    readonly method: number
    readonly flags: number
    readonly comp: number
    readonly raw: number
    readonly off: number
    readonly start: number
    readonly end: number
}

function isSafeZipPath(name: string): boolean {
    if (name.length === 0 || name.includes('\0') || name.startsWith('/')) return false
    return !name.replace(/\\/g, '/').split('/').includes('..')
}

function openZipArchive(bytes: Uint8Array) {
    if (bytes.byteLength < 22) bad('The document archive is incomplete or invalid.')
    const eocd = bytes.findLastIndex(
        (_, o) =>
            o <= bytes.byteLength - 22 &&
            u32(bytes, o) === 0x06054b50 &&
            o + 22 + u16(bytes, o + 20) === bytes.byteLength
    )
    if (eocd === -1) bad('The document archive is not a valid ZIP file.')
    const n = u16(bytes, eocd + 10)
    const cdSize = u32(bytes, eocd + 12)
    const cdOffset = u32(bytes, eocd + 16)
    if (n === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff)
        big('The document archive exceeds supported limits.')
    if (n > MAX_ENTRIES) big('The document archive contains too many entries.')
    if (cdOffset + cdSize > eocd) bad('The document archive directory is corrupted.')
    const entries: ZipEntryMeta[] = []
    const byName = new Map<string, ZipEntryMeta>()
    const utf8 = new TextDecoder('utf-8', { fatal: false })
    const decodeName = (offset: number, length: number) =>
        utf8.decode(bytes.subarray(offset, offset + length)).replace(/\\/g, '/')
    let c = cdOffset
    for (let i = 0; i < n; i += 1) {
        if (c + 46 > cdOffset + cdSize || u32(bytes, c) !== 0x02014b50)
            bad('The document archive directory is corrupted.')
        const flags = u16(bytes, c + 8)
        const method = u16(bytes, c + 10)
        const comp = u32(bytes, c + 20)
        const raw = u32(bytes, c + 24)
        const nameLen = u16(bytes, c + 28)
        const off = u32(bytes, c + 42)
        const next = c + 46 + nameLen + u16(bytes, c + 30) + u16(bytes, c + 32)
        if (next > cdOffset + cdSize) bad('The document archive directory is truncated.')
        const name = decodeName(c + 46, nameLen)
        c = next
        if (!isSafeZipPath(name)) continue
        if (byName.has(name.toLowerCase()))
            bad('The document archive contains duplicate entry names.')
        if (off + 30 > cdOffset || u32(bytes, off) !== 0x04034b50)
            bad('The document archive entry is corrupted.')
        const localNameLength = u16(bytes, off + 26)
        const start = off + 30 + localNameLength + u16(bytes, off + 28)
        const end = start + comp
        if (end > cdOffset) bad('The document archive entry is truncated.')
        if (decodeName(off + 30, localNameLength) !== name)
            bad('The document archive entry header does not match its directory.')
        const meta = { name, method, flags, comp, raw, off, start, end }
        entries.push(meta)
        byName.set(name.toLowerCase(), meta)
    }
    const byOffset = [...entries].sort((a, b) => a.off - b.off)
    if (byOffset.some((entry, i) => i > 0 && entry.off < byOffset[i - 1]!.end))
        bad('The document archive contains overlapping entries.')
    let totalInflated = 0
    function readEntryBytes(name: string): Uint8Array | null {
        const meta = byName.get(name.toLowerCase())
        if (meta === undefined) return null
        if ((meta.flags & 0x01) !== 0) bad('Encrypted documents cannot be read.')
        if (meta.raw > MAX_ENTRY_BYTES)
            big('A section of this document exceeds the maximum readable size.')
        checkRatio(meta.raw, meta.comp)
        const remaining = MAX_TOTAL_BYTES - totalInflated
        if (remaining <= 0 || meta.raw > remaining)
            big('The uncompressed document exceeds the maximum readable size.')
        const slice = bytes.subarray(meta.start, meta.end)
        let inflated: Uint8Array
        if (meta.method === 0) {
            if (slice.byteLength !== meta.raw)
                bad('The document archive entry size does not match its directory.')
            inflated = slice
        } else if (meta.method === 8) {
            try {
                const out = inflateRawSync(slice, {
                    maxOutputLength: Math.min(MAX_ENTRY_BYTES, remaining),
                })
                inflated = new Uint8Array(out.buffer, out.byteOffset, out.byteLength)
            } catch (error) {
                if ((error as { code?: unknown }).code === 'ERR_BUFFER_TOO_LARGE')
                    big('The uncompressed document exceeds the maximum readable size.')
                bad('The document archive could not be unpacked.')
            }
            if (inflated.byteLength !== meta.raw)
                big('The uncompressed document size does not match its directory.')
        } else {
            bad('This document uses an unsupported archive compression method.')
        }
        checkRatio(inflated.byteLength, meta.comp)
        totalInflated += inflated.byteLength
        if (totalInflated > MAX_TOTAL_BYTES)
            big('The uncompressed document exceeds the maximum readable size.')
        return inflated
    }
    return {
        entries,
        readText(name: string): string | null {
            const data = readEntryBytes(name)
            return data === null ? null : utf8.decode(data)
        },
    }
}

const namedEntities = new Map(
    'amp:& lt:< gt:> quot:" apos:\' nbsp:\u0020 ensp:\u0020 emsp:\u0020 mdash:\u2014 ndash:\u2013 hellip:\u2026 lsquo:\u2018 rsquo:\u2019 ldquo:\u201c rdquo:\u201d bull:\u2022 copy:\u00a9 reg:\u00ae trade:\u2122 euro:\u20ac pound:\u00a3 yen:\u00a5 rarr:\u2192 larr:\u2190 eacute:\u00e9 egrave:\u00e8 ecirc:\u00ea agrave:\u00e0 acirc:\u00e2 ccedil:\u00e7 ugrave:\u00f9 ocirc:\u00f4 uuml:\u00fc ouml:\u00f6 auml:\u00e4 ntilde:\u00f1 szlig:\u00df'
        .split(' ')
        .map(pair => pair.split(':') as [string, string])
)

function isValidCodePoint(code: number): boolean {
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
}

/** Single-pass entity decoder; never expands custom or recursive DTD entities. */
function decodeEntities(input: string): string {
    if (!input.includes('&')) return input
    return input.replace(
        /&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{2,10});/g,
        (full, body: string) => {
            if (!body.startsWith('#')) return namedEntities.get(body.toLowerCase()) ?? full
            const hex = body[1] === 'x'
            const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10)
            return isValidCodePoint(code) ? String.fromCodePoint(code) : full
        }
    )
}

const localName = (raw: string) =>
    (raw.includes(':') ? raw.slice(raw.indexOf(':') + 1) : raw).toLowerCase()

const attrPattern = /([^\s=/>]+)\s*(?:=\s*(?:"([^"]*)"?|'([^']*)'?|([^\s/>]*)))?/g

function readAttr(attrs: string, targetName: string): string | null {
    const target = targetName.toLowerCase()
    const targetLocal = localName(targetName)
    let fallback: string | null = null
    for (const match of attrs.matchAll(attrPattern)) {
        const value = match[2] ?? match[3] ?? match[4]
        if (value === undefined) continue
        const raw = match[1]!
        if (raw.toLowerCase() === target) return decodeEntities(value)
        if (fallback === null && localName(raw) === targetLocal) fallback = decodeEntities(value)
    }
    return fallback
}

const intAttr = (a: string, n: string) => Number.parseInt(readAttr(a, n) ?? '1', 10) || 1

type XmlToken =
    | { kind: 'open'; local: string; attrs: string; selfClosing: boolean }
    | { kind: 'close'; local: string }
    | { kind: 'text'; value: string }

function tagEnd(source: string, start: number, declaration = false): number {
    let quote = ''
    let depth = 0
    for (let i = start; i < source.length; i += 1) {
        const ch = source[i]!
        if (quote !== '') {
            if (ch === quote) quote = ''
        } else if (ch === '"' || ch === "'") quote = ch
        else if (declaration && ch === '[') depth += 1
        else if (declaration && ch === ']') depth = Math.max(0, depth - 1)
        else if (ch === '>' && depth === 0) return i
    }
    return -1
}

/** Single-pass tokenizer; skips comments, PIs, and DTD declarations, emits raw CDATA text. */
function* tokenizeXml(source: string): Generator<XmlToken> {
    const len = source.length
    let index = 0
    while (index < len) {
        const lt = source.indexOf('<', index)
        if (lt === -1) {
            yield { kind: 'text', value: source.slice(index) }
            return
        }
        if (lt > index) yield { kind: 'text', value: source.slice(index, lt) }
        if (source.startsWith('<!--', lt) || source.startsWith('<?', lt)) {
            const isComment = source.startsWith('<!--', lt)
            const end = source.indexOf(isComment ? '-->' : '?>', lt + (isComment ? 4 : 2))
            index = end === -1 ? len : end + (isComment ? 3 : 2)
            continue
        }
        if (source.startsWith('<![CDATA[', lt)) {
            const end = source.indexOf(']]>', lt + 9)
            yield { kind: 'text', value: source.slice(lt + 9, end === -1 ? len : end) }
            if (end === -1) return
            index = end + 3
            continue
        }
        if (source.startsWith('<!', lt)) {
            const end = tagEnd(source, lt + 2, true)
            index = end === -1 ? len : end + 1
            continue
        }
        const end = tagEnd(source, lt + 1)
        if (end === -1) return
        const tag = source.slice(lt + 1, end).trim()
        index = end + 1
        if (tag.length === 0) continue
        if (tag.startsWith('/')) {
            const raw = tag.slice(1).trim().split(/\s+/)[0] ?? ''
            if (raw.length > 0) yield { kind: 'close', local: localName(raw) }
            continue
        }
        const selfClosing = tag.endsWith('/')
        const b = selfClosing ? tag.slice(0, -1).trimEnd() : tag
        let n = 0
        while (n < b.length && !/\s/.test(b[n]!)) n += 1
        const raw = b.slice(0, n)
        if (raw.length > 0)
            yield { kind: 'open', local: localName(raw), attrs: b.slice(n), selfClosing }
    }
}

function formatMarkdownTable(rows: readonly (readonly string[])[]): string {
    const nonEmpty = rows.filter(row => row.some(cell => cell.trim() !== ''))
    const width = Math.max(0, ...nonEmpty.map(row => row.length))
    if (width === 0) return ''
    const esc = (v: string) =>
        v
            .replace(/\|/g, '\\|')
            .replace(/\s*\n+\s*/g, ' ')
            .trim()
    const pad = (row: readonly string[]) =>
        `| ${Array.from({ length: width }, (_, i) => esc(row[i] ?? '')).join(' | ')} |`
    const separator = `| ${Array.from({ length: width }, () => '---').join(' | ')} |`
    return [pad(nonEmpty[0]!), separator, ...nonEmpty.slice(1).map(pad)].join('\n')
}

function* opens(xml: string, local: string): Generator<OpenToken> {
    for (const token of tokenizeXml(xml))
        if (token.kind === 'open' && token.local === local) yield token
}

type OpenToken = Extract<XmlToken, { kind: 'open' }>

interface BlockSpec {
    readonly paras: readonly string[]
    readonly textTag?: string
    readonly skipTags?: readonly string[]
    readonly onOpen?: (token: OpenToken, setHeading: (level: number) => void) => void
    readonly inlineTags?: Record<string, string | ((token: OpenToken) => string)>
    readonly table?: { readonly open: string; readonly row: string; readonly cell: string }
    readonly cellRepeat?: (attrs: string) => number
    readonly trimRow?: boolean
    readonly rawText?: boolean
    readonly sections?: {
        readonly open: string
        readonly nameAttr: string
        readonly title: (name: string | null, n: number) => string
    }
    readonly rowRepeat?: (attrs: string) => number
    readonly sheets?: {
        readonly title?: string | ((attrs: string) => string | null)
        readonly budget?: Budget
        readonly mode?: 'xlsx'
        readonly shared?: readonly string[]
        readonly onSheet: (title: string, rows: string[]) => void
    }
}

/** Paragraph blocks with optional markdown tables or page sections. */
function extractBlocks(xml: string, spec: BlockSpec): string[] {
    const tbl = spec.table,
        sh = spec.sheets,
        sec = spec.sections
    const tt = spec.textTag,
        raw = spec.rawText,
        trim = spec.trimRow
    const skip = spec.skipTags,
        cellRep = spec.cellRepeat
    const xlsxMode = sh?.mode === 'xlsx'
    const blocks: string[] = []
    const budget: Budget = sh?.budget ?? { cells: 0, chars: 0 }
    let sheetRows: string[] = [],
        currentTable: string[][] = [],
        parts: string[] = []
    let sheetTitle = '',
        pending = '',
        paraKind = ''
    let rowRepeats = 1,
        cellCol = 0,
        nextCol = 0,
        sheetsDone = 0,
        groupNo = 0
    let totalChars = 0,
        deleted = 0,
        tableDepth = 0,
        cellRepeats = 1,
        heading = 0
    let inText = false,
        inGroup = false
    let row: string[] | null = null,
        cell: string[] | null = null
    const pushBlock = (text: string) => {
        if (text === '' || totalChars >= MAX_CHARS) return
        blocks.push(text)
        totalChars += text.length
    }
    for (const token of tokenizeXml(xml)) {
        if (!raw && (sh ? sheetFull(budget) : totalChars >= MAX_CHARS)) break
        if (token.kind === 'open') {
            if (skip?.includes(token.local)) {
                if (!token.selfClosing) deleted += 1
                continue
            }
            if (deleted > 0) continue
            if (sec && token.local === sec.open && !token.selfClosing) {
                inGroup = true
                groupNo += 1
                pending = `## ${sec.title(readAttr(token.attrs, sec.nameAttr), groupNo)}`
            } else if (tbl && token.local === tbl.open && !token.selfClosing) {
                tableDepth += 1
                if (tableDepth === 1) {
                    currentTable = []
                    if (sh) {
                        sheetRows = []
                        const titleValue =
                            typeof sh.title === 'function' ? sh.title(token.attrs) : sh.title
                        sheetTitle = titleValue ?? `Sheet ${sheetsDone + 1}`
                    }
                }
            } else if (tbl && token.local === tbl.row && tableDepth === 1 && !token.selfClosing) {
                if (!sh || sheetRows.length < MAX_ROWS) {
                    row = []
                    rowRepeats = spec.rowRepeat?.(token.attrs) ?? 1
                    nextCol = 0
                }
            } else if (tbl && token.local === tbl.cell && tableDepth === 1) {
                cellRepeats = cellRep?.(token.attrs) ?? 1
                if (sh) {
                    pending = token.attrs
                    if (xlsxMode) {
                        const letters = /^([A-Z]+)\d+$/i.exec(readAttr(token.attrs, 'r') ?? '')
                        const parsed =
                            letters === null ? -1 : columnIndex(letters[1]!.toUpperCase())
                        cellCol = parsed >= 0 ? parsed : nextCol
                        nextCol = cellCol + 1
                        parts = []
                    }
                }
                if (token.selfClosing) {
                    if (cellRep && (sh || cellRepeats <= 16) && row !== null) {
                        for (let r = 0; r < cellRepeats && row.length < MAX_COLS; r += 1)
                            row.push('')
                    }
                } else cell = []
            } else if (spec.paras.includes(token.local) && !token.selfClosing) {
                paraKind = token.local
                heading = 0
                spec.onOpen?.(token, level => (heading = level))
                parts = []
            } else if (
                !token.selfClosing &&
                ((paraKind !== '' && tt && token.local === tt) ||
                    (cell !== null && xlsxMode && (token.local === 'v' || token.local === 't')))
            ) {
                inText = true
            } else if (paraKind !== '') {
                spec.onOpen?.(token, level => (heading = level))
                const inlineValue = spec.inlineTags?.[token.local]
                if (inlineValue !== undefined)
                    parts.push(typeof inlineValue === 'string' ? inlineValue : inlineValue(token))
            }
        } else if (token.kind === 'close') {
            if (skip?.includes(token.local)) {
                if (deleted > 0) deleted -= 1
                continue
            }
            if (deleted > 0) continue
            if (
                (tt && token.local === tt) ||
                (xlsxMode && (token.local === 'v' || token.local === 't'))
            )
                inText = false
            else if (token.local === paraKind && paraKind !== '') {
                inText = false
                paraKind = ''
                const text = raw ? parts.join('') : parts.join('').trim()
                if (raw) blocks.push(text)
                else if (text !== '') {
                    if (inGroup) {
                        if (pending !== '') {
                            pushBlock(pending)
                            pending = ''
                        }
                        pushBlock(text)
                    } else if (!sec) {
                        if (tableDepth >= 1 && cell !== null) cell.push(text)
                        else if (!sh)
                            pushBlock(heading > 0 ? `${'#'.repeat(heading)} ${text}` : text)
                    }
                }
            } else if (sec && token.local === sec.open && inGroup) {
                inGroup = false
                pending = ''
            } else if (tbl && token.local === tbl.cell && tableDepth === 1 && cell !== null) {
                if (xlsxMode) {
                    if (cellCol < MAX_COLS && row !== null) {
                        const raw = parts.join('')
                        const type = readAttr(pending, 't') ?? ''
                        const idx = Number.parseInt(raw, 10)
                        const resolved =
                            type === 'b'
                                ? raw === '1'
                                    ? 'TRUE'
                                    : 'FALSE'
                                : type === 's'
                                  ? Number.isInteger(idx) && idx >= 0
                                      ? (sh?.shared?.[idx] ?? '')
                                      : ''
                                  : raw
                        const value = resolved.replace(/[\r\n\t]+/g, ' ').trim()
                        if (value !== '') {
                            while (row.length < cellCol) row.push('')
                            row[cellCol] = value
                            budget.cells += 1
                        }
                    }
                } else if (sh) {
                    const text = cell
                        .join(' ')
                        .replace(/[\r\n\t]+/g, ' ')
                        .trim()
                    if (row !== null) {
                        for (let r = 0; r < cellRepeats && row.length < MAX_COLS; r += 1)
                            row.push(text)
                    }
                } else if (cellRep) {
                    const text = cell.join(' ')
                    if (row !== null && !(text === '' && cellRepeats > 16)) {
                        for (let r = 0; r < cellRepeats && row.length < MAX_COLS; r += 1)
                            row.push(text)
                    }
                } else row?.push(cell.join(' '))
                cell = null
            } else if (tbl && token.local === tbl.row && tableDepth === 1 && row !== null) {
                if (sh) {
                    if (trim) while (row.length > 0 && row[row.length - 1] === '') row.pop()
                    if (row.length > 0) {
                        const reps = xlsxMode ? 1 : Math.min(rowRepeats, 1_000)
                        const per = xlsxMode ? 0 : Math.max(1, row.filter(c => c !== '').length)
                        emitRow(budget, sheetRows, row.join('\t'), reps, per)
                    }
                } else {
                    if (trim) while (row.length > 0 && row[row.length - 1] === '') row.pop()
                    if (row.length > 0) currentTable.push(row)
                }
                row = null
            } else if (tbl && token.local === tbl.open && tableDepth > 0) {
                if (tableDepth === 1) {
                    if (sh) {
                        if (sheetRows.length > 0) {
                            sh.onSheet(sheetTitle, sheetRows)
                            sheetsDone += 1
                        }
                    } else {
                        pushBlock(formatMarkdownTable(currentTable))
                        currentTable = []
                    }
                }
                tableDepth -= 1
            }
        } else if (
            token.kind === 'text' &&
            deleted === 0 &&
            (paraKind !== '' || cell !== null) &&
            ((!tt && !xlsxMode) || inText)
        ) {
            parts.push(decodeEntities(token.value))
        }
    }
    return blocks
}

function readDocx(bytes: Uint8Array): OfficeExtractionResult {
    const zip = openZipArchive(bytes)
    const main = zip.readText('word/document.xml')
    if (main === null) bad('The Word document is missing its main content.')
    const spec: BlockSpec = {
        paras: ['p'],
        textTag: 't',
        skipTags: ['del', 'deltext'],
        table: { open: 'tbl', row: 'tr', cell: 'tc' },
        onOpen: (token, setHeading) => {
            if (token.local !== 'pstyle') return
            const val = readAttr(token.attrs, 'val') ?? ''
            const match = /^(?:Heading|Titre|Overskrift|Title)(\d)?$/i.exec(val)
            if (match !== null) setHeading(match[1] ? clampInt(Number(match[1]), 1, 6) : 1)
        },
        inlineTags: { tab: '\t', br: '\n', cr: '\n' },
    }
    const blocks = extractBlocks(main, spec)
    for (const extra of ['word/footnotes.xml', 'word/endnotes.xml']) {
        const xml = zip.readText(extra)
        if (xml !== null) blocks.push(...extractBlocks(xml, spec))
    }
    return { kind: 'text', text: clampText(blocks.join('\n\n')) }
}

const columnIndex = (letters: string) =>
    [...letters].reduce((r, ch) => {
        const c = ch.charCodeAt(0) - 64
        return r < 0 || c < 1 || c > 26 ? -1 : r * 26 + c
    }, 0) - 1

function resolveZipPath(baseDir: string, target: string): string {
    const clean = target.replace(/\\/g, '/')
    if (clean.startsWith('/')) return clean.slice(1)
    const resolved = baseDir.split('/').filter(Boolean)
    for (const segment of clean.split('/')) {
        if (segment === '..') resolved.pop()
        else if (segment !== '' && segment !== '.') resolved.push(segment)
    }
    return resolved.join('/')
}

type Budget = { cells: number; chars: number }
const sheetFull = (budget: Budget) => budget.cells >= MAX_CELLS || budget.chars >= MAX_CHARS

function emitRow(budget: Budget, rows: string[], line: string, repeats: number, perRow: number) {
    const count = Math.min(repeats, MAX_ROWS - rows.length)
    for (let r = 0; r < count; r += 1) {
        if (sheetFull(budget)) break
        const kept = line.slice(0, MAX_CHARS - budget.chars)
        rows.push(kept)
        budget.chars += kept.length
        budget.cells += perRow
    }
}

function readXlsx(bytes: Uint8Array): OfficeExtractionResult {
    const zip = openZipArchive(bytes)
    const workbook = zip.readText('xl/workbook.xml')
    if (workbook === null) bad('The Excel workbook is missing xl/workbook.xml.')
    const targets = new Map<string, string>()
    const rels = zip.readText('xl/_rels/workbook.xml.rels') ?? ''
    for (const token of opens(rels, 'relationship')) {
        const id = readAttr(token.attrs, 'Id')
        const target = readAttr(token.attrs, 'Target')
        if (id !== null && target !== null) targets.set(id, resolveZipPath('xl', target))
    }
    const specs: { title: string; path: string }[] = []
    for (const token of opens(workbook, 'sheet')) {
        const title = readAttr(token.attrs, 'name') ?? `Sheet ${specs.length + 1}`
        const relId = readAttr(token.attrs, 'r:id') ?? readAttr(token.attrs, 'id')
        const path = targets.get(relId ?? '') ?? `xl/worksheets/sheet${specs.length + 1}.xml`
        specs.push({ title, path })
    }
    if (specs.length === 0) bad('The Excel workbook contains no sheets.')
    const sharedXml = zip.readText('xl/sharedStrings.xml')
    const sharedStrings =
        sharedXml === null
            ? []
            : extractBlocks(sharedXml, { paras: ['si'], textTag: 't', rawText: true })
    const sheets: { title: string; rows: string[] }[] = []
    const budget: Budget = { cells: 0, chars: 0 }
    for (const spec of specs) {
        if (sheetFull(budget)) break
        const xml = zip.readText(spec.path)
        if (xml === null) continue
        extractBlocks(xml, {
            paras: [],
            table: { open: 'sheetdata', row: 'row', cell: 'c' },
            sheets: {
                title: spec.title,
                budget,
                mode: 'xlsx',
                shared: sharedStrings,
                onSheet: (title, rows) => sheets.push({ title, rows }),
            },
        })
    }
    return { kind: 'sheets', sheets }
}

function readPptx(bytes: Uint8Array): OfficeExtractionResult {
    const zip = openZipArchive(bytes)
    const slides = zip.entries
        .flatMap(entry => {
            const match = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(entry.name)
            return match === null
                ? []
                : [{ name: entry.name, number: Number.parseInt(match[1]!, 10) }]
        })
        .sort((a, b) => a.number - b.number)
    if (slides.length === 0) bad('The presentation contains no readable slides.')
    const drawing: BlockSpec = { paras: ['p'], textTag: 't', inlineTags: { br: '\n' } }
    const sections: string[] = []
    let totalChars = 0
    for (const slide of slides) {
        if (totalChars >= MAX_CHARS) break
        const xml = zip.readText(slide.name)
        if (xml === null) continue
        const lines = extractBlocks(xml, drawing)
        const notesXml = zip.readText(`ppt/notesSlides/notesSlide${slide.number}.xml`)
        const notes = notesXml === null ? [] : extractBlocks(notesXml, drawing)
        if (lines.length === 0 && notes.length === 0) continue
        const section = [`## Slide ${slide.number}`, ...lines, ...notes].join('\n\n')
        sections.push(section)
        totalChars += section.length
    }
    return { kind: 'text', text: clampText(sections.join('\n\n')) }
}

function readOdtText(bytes: Uint8Array, missing: string): OfficeExtractionResult {
    const zip = openZipArchive(bytes)
    const content = zip.readText('content.xml')
    if (content === null) bad(missing)
    const blocks = extractBlocks(content, {
        paras: ['p', 'h'],
        table: { open: 'table', row: 'table-row', cell: 'table-cell' },
        trimRow: true,
        onOpen: (token, setHeading) => {
            if (token.local === 'h')
                setHeading(clampInt(intAttr(token.attrs, 'outline-level'), 1, 6))
        },
        cellRepeat: attrs => clampInt(intAttr(attrs, 'number-columns-repeated'), 1, MAX_COLS),
        inlineTags: {
            tab: '\t',
            'line-break': '\n',
            s: token => ' '.repeat(Math.min(32, Math.max(1, intAttr(token.attrs, 'c')))),
        },
    })
    return { kind: 'text', text: clampText(blocks.join('\n\n')) }
}

function readOds(bytes: Uint8Array): OfficeExtractionResult {
    const zip = openZipArchive(bytes)
    const content = zip.readText('content.xml')
    if (content === null) bad('The OpenDocument spreadsheet is missing content.xml.')
    const sheets: { title: string; rows: string[] }[] = []
    extractBlocks(content, {
        paras: ['p', 'h'],
        table: { open: 'table', row: 'table-row', cell: 'table-cell' },
        trimRow: true,
        rowRepeat: attrs => intAttr(attrs, 'number-rows-repeated'),
        cellRepeat: attrs => intAttr(attrs, 'number-columns-repeated'),
        inlineTags: { tab: ' ', 'line-break': ' ', s: ' ' },
        sheets: {
            title: attrs => readAttr(attrs, 'name'),
            onSheet: (title, rows) => sheets.push({ title, rows }),
        },
    })
    return { kind: 'sheets', sheets }
}

function readOdp(bytes: Uint8Array): OfficeExtractionResult {
    const zip = openZipArchive(bytes)
    const content = zip.readText('content.xml')
    if (content === null) bad('The OpenDocument presentation is missing content.xml.')
    const sections = extractBlocks(content, {
        paras: ['p', 'h'],
        sections: {
            open: 'page',
            nameAttr: 'name',
            title: (name, n) => (name && !/^page\d+$/i.test(name) ? name : `Slide ${n}`),
        },
        inlineTags: { s: ' ', 'line-break': '\n' },
    })
    return { kind: 'text', text: clampText(sections.join('\n\n')) }
}

const htmlSkipTags = new Set('script style noscript svg template head'.split(' '))
const htmlBlockCloseTags = new Set(
    'p div section article blockquote pre ul ol table header footer main'.split(' ')
)

/** HTML to markdown; unclosed skip tags discard through EOF. */
function htmlToMarkdown(html: string): string {
    const out: string[] = []
    let totalChars = 0,
        skipDepth = 0,
        headingLevel = 0,
        mode = 0
    let skipTag: string | null = null
    let parts: string[] = []
    const append = (chunk: string) => {
        if (chunk === '' || totalChars >= MAX_CHARS) return
        out.push(chunk)
        totalChars += chunk.length
    }
    const flush = (prefix: string, suffix = '') => {
        const text = parts.join('').replace(/\s+/g, ' ').trim()
        parts = []
        if (text !== '') append(prefix + text + suffix)
    }
    for (const token of tokenizeXml(html)) {
        if (totalChars >= MAX_CHARS) break
        if (skipTag !== null) {
            if (token.kind === 'open' && token.local === skipTag && !token.selfClosing)
                skipDepth += 1
            else if (token.kind === 'close' && token.local === skipTag && --skipDepth <= 0)
                skipTag = null
            continue
        }
        if (token.kind === 'open') {
            if (htmlSkipTags.has(token.local)) {
                if (!token.selfClosing) {
                    skipTag = token.local
                    skipDepth = 1
                }
                continue
            }
            if (token.local === 'br') {
                if (mode > 0) parts.push(' ')
                else append('\n')
            } else if (/^h[1-6]$/.test(token.local) && !token.selfClosing) {
                mode = 1
                headingLevel = Number(token.local[1])
                parts = []
            } else if (token.local === 'li' && !token.selfClosing) {
                mode = 2
                parts = []
            }
        } else if (token.kind === 'close') {
            if (/^h[1-6]$/.test(token.local) && mode === 1) {
                flush(`\n\n${'#'.repeat(headingLevel)} `, '\n\n')
                mode = 0
                headingLevel = 0
            } else if (token.local === 'li' && mode === 2) {
                flush('\n- ')
                mode = 0
            } else if (token.local === 'tr') append('\n')
            else if (token.local === 'td' || token.local === 'th') append('\t')
            else if (htmlBlockCloseTags.has(token.local)) append('\n\n')
        } else if (token.kind === 'text' && skipTag === null) {
            const decoded = decodeEntities(token.value)
            if (mode > 0) parts.push(decoded)
            else append(decoded)
        }
    }
    const lines = out
        .join('')
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map(line => line.replace(/^[ \t]+|[ \t]+$/g, ''))
    return lines
        .filter((line, i) => line !== '' || (i > 0 && lines[i - 1] !== ''))
        .join('\n')
        .trim()
}

function readEpub(bytes: Uint8Array): OfficeExtractionResult {
    const zip = openZipArchive(bytes)
    const container = zip.readText('META-INF/container.xml')
    if (container === null) bad('The EPUB file is missing META-INF/container.xml.')
    let opfPath: string | null = null
    for (const token of opens(container, 'rootfile')) {
        opfPath = readAttr(token.attrs, 'full-path')
        if (opfPath !== null) break
    }
    if (opfPath === null) bad('The EPUB container does not name an OPF package.')
    const opfXml = zip.readText(opfPath)
    if (opfXml === null) bad('The EPUB package file could not be read.')
    const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : ''
    const manifest = new Map<string, string>()
    for (const token of opens(opfXml, 'item')) {
        const id = readAttr(token.attrs, 'id')
        const href = readAttr(token.attrs, 'href')
        if (id === null || href === null) continue
        const clean = href.split('#')[0] ?? href
        let decoded = clean
        try {
            decoded = decodeURIComponent(clean)
        } catch {
            decoded = clean
        }
        manifest.set(id, resolveZipPath(opfDir, decoded))
    }
    const spineIds: string[] = []
    for (const token of opens(opfXml, 'itemref')) {
        const idref = readAttr(token.attrs, 'idref')
        if (idref !== null) spineIds.push(idref)
    }
    const chapters: string[] = []
    let totalChars = 0
    for (const idref of spineIds) {
        if (totalChars >= MAX_CHARS) break
        const path = manifest.get(idref)
        if (path === undefined) continue
        const html = zip.readText(path)
        if (html === null) continue
        const text = htmlToMarkdown(html)
        if (text !== '') {
            chapters.push(text)
            totalChars += text.length
        }
    }
    return { kind: 'text', text: clampText(chapters.join('\n\n')) }
}

const rtfSkip = new Set(
    'fonttbl colortbl stylesheet info pict object header footer headerl headerr headerf footerl footerr footerf fldinst listtable listoverridetable revtbl rsidtbl generator themedata colorschememapping datastore latentstyles xmlnstbl'.split(
        ' '
    )
)
const rtfWords = new Map(
    'par:\n line:\n row:\n tab:\t cell:\t emdash:\u2014 endash:\u2013 lquote:\u2018 rquote:\u2019 ldblquote:\u201c rdblquote:\u201d'
        .split(' ')
        .map(pair => pair.split(':') as [string, string])
)
const win1252Decoder = new TextDecoder('windows-1252', { fatal: false })

function readRtf(bytes: Uint8Array): OfficeExtractionResult {
    const raw = new TextDecoder('latin1').decode(bytes)
    const src = raw.startsWith('\u00ef\u00bb\u00bf') ? raw.slice(3) : raw
    if (!src.trimStart().startsWith('{\\rtf')) bad('The file is not a valid RTF document.')
    const stack: { uc: number; skip: boolean }[] = [{ uc: 1, skip: false }]
    const out: string[] = []
    let outChars = 0
    const emit = (text: string) => {
        if (stack[stack.length - 1]!.skip) return
        out.push(text)
        outChars += text.length
    }
    let index = 0
    while (index < src.length && outChars < MAX_CHARS) {
        const ch = src[index]!
        const state = stack[stack.length - 1]!
        if (ch === '{') {
            if (stack.length >= MAX_DEPTH) bad('The RTF document nesting is too deep.')
            stack.push({ uc: state.uc, skip: state.skip })
            index += 1
        } else if (ch === '}') {
            if (stack.length > 1) stack.pop()
            index += 1
        } else if (ch === '\r' || ch === '\n') index += 1
        else if (ch !== '\\') {
            emit(ch)
            index += 1
        } else {
            index += 1
            if (index >= src.length) break
            const next = src[index]!
            if (next === '*' && !state.skip) {
                state.skip = true
                index += 1
            } else if (next === '\\' || next === '{' || next === '}') {
                emit(next)
                index += 1
            } else if (next === '~') {
                emit(' ')
                index += 1
            } else if (next === "'") {
                const hex = src.slice(index + 1, index + 3)
                if (/^[0-9a-fA-F]{2}$/.test(hex)) {
                    emit(win1252Decoder.decode(new Uint8Array([Number.parseInt(hex, 16)])))
                    index += 3
                } else index += 1
            } else if (next === '\n' || next === '\r') {
                emit('\n')
                index += 1
            } else {
                const wordStart = index
                while (index < src.length && /[a-zA-Z]/.test(src[index]!)) index += 1
                const word = src.slice(wordStart, index)
                let param: number | null = null
                if (index < src.length && (src[index] === '-' || /[0-9]/.test(src[index]!))) {
                    const numStart = index
                    if (src[index] === '-') index += 1
                    while (index < src.length && /[0-9]/.test(src[index]!)) index += 1
                    param = Number.parseInt(src.slice(numStart, index), 10)
                }
                if (src[index] === ' ') index += 1
                if (word === 'bin' && param !== null && param > 0) {
                    index = Math.min(src.length, index + param)
                } else if (rtfSkip.has(word)) state.skip = true
                else if (word === 'uc' && param !== null && param >= 0)
                    state.uc = Math.min(param, 8)
                else if (!state.skip && rtfWords.has(word)) emit(rtfWords.get(word)!)
                else if (!state.skip && word === 'u' && param !== null) {
                    const code = param < 0 ? param + 65_536 : param
                    if (isValidCodePoint(code)) emit(String.fromCodePoint(code))
                    for (let k = 0; k < state.uc && index < src.length; k += 1) {
                        if (src[index] === '\\' && src[index + 1] === "'") index += 4
                        else if (src[index] === '{' || src[index] === '}') break
                        else index += 1
                    }
                }
            }
        }
    }
    const text = out
        .join('')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    return { kind: 'text', text: clampText(text) }
}

const readers = {
    docx: readDocx,
    xlsx: readXlsx,
    pptx: readPptx,
    odt: (bytes: Uint8Array) => readOdtText(bytes, 'The OpenDocument file is missing content.xml.'),
    ods: readOds,
    odp: readOdp,
    epub: readEpub,
    html: (bytes: Uint8Array): OfficeExtractionResult => ({
        kind: 'text',
        text: clampText(htmlToMarkdown(new TextDecoder('utf-8', { fatal: false }).decode(bytes))),
    }),
    rtf: readRtf,
} as const

export type OfficeFormat = keyof typeof readers

export function extractOfficeDocument(
    format: OfficeFormat,
    bytes: Uint8Array
): OfficeExtractionResult {
    return readers[format](bytes)
}
