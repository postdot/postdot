// cspell:words colorschememapping colortbl deltext emdash endash eocd fldinst fonttbl footerf footerl footerr headerf headerl headerr latentstyles ldblquote listoverridetable listtable lquote Overskrift pstyle rdblquote revtbl rootfile rquote rsidtbl themedata xmlnstbl
import { inflateRawSync } from 'node:zlib'

/**
 * Hardened, zero-dependency, linear-time readers for Office (DOCX, XLSX, PPTX),
 * OpenDocument (ODT, ODS, ODP), EPUB, HTML, and RTF files.
 *
 * Security invariants:
 * - ZIP entries are validated before and during unpacking: entry count cap,
 *   per-entry and total uncompressed byte caps, compression-ratio bomb check,
 *   `maxOutputLength` on `inflateRawSync`, exact length verification for both
 *   stored and deflated entries, duplicate-name rejection, local-header name
 *   verification, and non-overlapping byte-range checks. Encrypted entries and
 *   path traversal entries are rejected.
 * - XML/HTML parsing uses O(n) single-pass scanning (no quadratic lazy regexes)
 *   and never resolves DTDs or custom/external entities (immune to XXE and
 *   billion-laughs expansion). Unclosed `<script>`/`<style>` blocks are
 *   discarded through EOF.
 * - Spreadsheet extractors enforce total output character and cell budgets
 *   across all sheets and repeats.
 * - RTF parsing caps group nesting depth and skips `\binN` binary runs cleanly.
 * - Macros (`vbaProject.bin`, scripts) are never read or executed.
 */

export type OfficeFormat =
    | 'docx'
    | 'xlsx'
    | 'pptx'
    | 'odt'
    | 'ods'
    | 'odp'
    | 'epub'
    | 'html'
    | 'rtf'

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

const MAX_ZIP_ENTRIES = 1_000
const MAX_ENTRY_UNCOMPRESSED_BYTES = 20 * 1024 * 1024
const MAX_TOTAL_UNCOMPRESSED_BYTES = 64 * 1024 * 1024
const MAX_COMPRESSION_RATIO = 100
const RATIO_CHECK_MIN_UNCOMPRESSED = 64 * 1024
const MAX_EXTRACTED_CHARS = 4_000_000
const MAX_SHEET_COLUMNS = 256
const MAX_SHEET_ROWS = 50_000
const MAX_TOTAL_CELLS = 500_000
const MAX_ODS_ROW_REPEAT = 1_000
const MAX_RTF_DEPTH = 256

const EOCD_SIGNATURE = 0x06054b50
const CD_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50

interface ZipEntryMeta {
    readonly name: string
    readonly method: number
    readonly flags: number
    readonly compressedSize: number
    readonly uncompressedSize: number
    readonly localHeaderOffset: number
    readonly dataStart: number
    readonly dataEnd: number
}

interface ZipArchive {
    readonly entries: readonly ZipEntryMeta[]
    readText(name: string): string | null
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
    return bytes[offset]! | (bytes[offset + 1]! << 8)
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
    return (
        (bytes[offset]! |
            (bytes[offset + 1]! << 8) |
            (bytes[offset + 2]! << 16) |
            (bytes[offset + 3]! << 24)) >>>
        0
    )
}

function isSafeZipPath(name: string): boolean {
    if (name.length === 0 || name.includes('\0') || name.startsWith('/')) return false
    const normalized = name.replace(/\\/g, '/')
    if (normalized.startsWith('/')) return false
    for (const segment of normalized.split('/')) {
        if (segment === '..') return false
    }
    return true
}

function openZipArchive(bytes: Uint8Array): ZipArchive {
    if (bytes.byteLength < 22) {
        throw new OfficeReadError('unreadable', 'The document archive is incomplete or invalid.')
    }

    const minOffset = Math.max(0, bytes.byteLength - 65_557)
    let eocdOffset = -1
    for (let offset = bytes.byteLength - 22; offset >= minOffset; offset -= 1) {
        if (readUint32LE(bytes, offset) === EOCD_SIGNATURE) {
            const commentLength = readUint16LE(bytes, offset + 20)
            if (offset + 22 + commentLength === bytes.byteLength) {
                eocdOffset = offset
                break
            }
        }
    }
    if (eocdOffset === -1) {
        throw new OfficeReadError('unreadable', 'The document archive is not a valid ZIP file.')
    }

    const totalEntries = readUint16LE(bytes, eocdOffset + 10)
    const cdSize = readUint32LE(bytes, eocdOffset + 12)
    const cdOffset = readUint32LE(bytes, eocdOffset + 16)
    if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
        throw new OfficeReadError('too_large', 'The document archive exceeds supported limits.')
    }
    if (totalEntries > MAX_ZIP_ENTRIES) {
        throw new OfficeReadError('too_large', 'The document archive contains too many entries.')
    }
    if (cdOffset + cdSize > eocdOffset) {
        throw new OfficeReadError('unreadable', 'The document archive directory is corrupted.')
    }

    const entriesList: ZipEntryMeta[] = []
    const byLowerName = new Map<string, ZipEntryMeta>()
    const utf8 = new TextDecoder('utf-8', { fatal: false })
    let cursor = cdOffset

    for (let index = 0; index < totalEntries; index += 1) {
        if (cursor + 46 > cdOffset + cdSize || readUint32LE(bytes, cursor) !== CD_SIGNATURE) {
            throw new OfficeReadError('unreadable', 'The document archive directory is corrupted.')
        }
        const flags = readUint16LE(bytes, cursor + 8)
        const method = readUint16LE(bytes, cursor + 10)
        const compressedSize = readUint32LE(bytes, cursor + 20)
        const uncompressedSize = readUint32LE(bytes, cursor + 24)
        const nameLength = readUint16LE(bytes, cursor + 28)
        const extraLength = readUint16LE(bytes, cursor + 30)
        const commentLength = readUint16LE(bytes, cursor + 32)
        const localHeaderOffset = readUint32LE(bytes, cursor + 42)
        const nameStart = cursor + 46
        const nextCursor = nameStart + nameLength + extraLength + commentLength
        if (nextCursor > cdOffset + cdSize) {
            throw new OfficeReadError('unreadable', 'The document archive directory is truncated.')
        }
        const rawName = utf8.decode(bytes.subarray(nameStart, nameStart + nameLength))
        const name = rawName.replace(/\\/g, '/')
        cursor = nextCursor

        if (!isSafeZipPath(name)) continue
        const lower = name.toLowerCase()
        if (byLowerName.has(lower)) {
            throw new OfficeReadError(
                'unreadable',
                'The document archive contains duplicate entry names.'
            )
        }

        // Validate local header and compute exact byte span for overlap detection.
        if (
            localHeaderOffset + 30 > cdOffset ||
            readUint32LE(bytes, localHeaderOffset) !== LOCAL_SIGNATURE
        ) {
            throw new OfficeReadError('unreadable', 'The document archive entry is corrupted.')
        }
        const localNameLength = readUint16LE(bytes, localHeaderOffset + 26)
        const localExtraLength = readUint16LE(bytes, localHeaderOffset + 28)
        const localNameStart = localHeaderOffset + 30
        const dataStart = localNameStart + localNameLength + localExtraLength
        const dataEnd = dataStart + compressedSize
        if (dataEnd > cdOffset) {
            throw new OfficeReadError('unreadable', 'The document archive entry is truncated.')
        }
        const localName = utf8
            .decode(bytes.subarray(localNameStart, localNameStart + localNameLength))
            .replace(/\\/g, '/')
        if (localName !== name) {
            throw new OfficeReadError(
                'unreadable',
                'The document archive entry header does not match its directory.'
            )
        }

        const meta: ZipEntryMeta = {
            name,
            method,
            flags,
            compressedSize,
            uncompressedSize,
            localHeaderOffset,
            dataStart,
            dataEnd,
        }
        entriesList.push(meta)
        byLowerName.set(lower, meta)
    }

    // Reject overlapping or aliased entries (e.g. two CD entries pointing to the same data).
    const byOffset = [...entriesList].sort((a, b) => a.localHeaderOffset - b.localHeaderOffset)
    for (let index = 1; index < byOffset.length; index += 1) {
        const previous = byOffset[index - 1]!
        const current = byOffset[index]!
        if (current.localHeaderOffset < previous.dataEnd) {
            throw new OfficeReadError(
                'unreadable',
                'The document archive contains overlapping entries.'
            )
        }
    }

    let totalInflated = 0

    function readEntryBytes(name: string): Uint8Array | null {
        const meta = byLowerName.get(name.toLowerCase())
        if (meta === undefined) return null
        if ((meta.flags & 0x01) !== 0) {
            throw new OfficeReadError('unreadable', 'Encrypted documents cannot be read.')
        }
        if (meta.uncompressedSize > MAX_ENTRY_UNCOMPRESSED_BYTES) {
            throw new OfficeReadError(
                'too_large',
                'A section of this document exceeds the maximum readable size.'
            )
        }
        if (
            meta.uncompressedSize >= RATIO_CHECK_MIN_UNCOMPRESSED &&
            (meta.compressedSize === 0 ||
                meta.uncompressedSize / meta.compressedSize > MAX_COMPRESSION_RATIO)
        ) {
            throw new OfficeReadError(
                'too_large',
                'This document has an unsafe compression ratio and cannot be read.'
            )
        }
        const remaining = MAX_TOTAL_UNCOMPRESSED_BYTES - totalInflated
        if (remaining <= 0 || meta.uncompressedSize > remaining) {
            throw new OfficeReadError(
                'too_large',
                'The uncompressed document exceeds the maximum readable size.'
            )
        }

        const slice = bytes.subarray(meta.dataStart, meta.dataEnd)
        let inflated: Uint8Array
        if (meta.method === 0) {
            if (slice.byteLength !== meta.uncompressedSize) {
                throw new OfficeReadError(
                    'unreadable',
                    'The document archive entry size does not match its directory.'
                )
            }
            if (slice.byteLength > MAX_ENTRY_UNCOMPRESSED_BYTES || slice.byteLength > remaining) {
                throw new OfficeReadError(
                    'too_large',
                    'A section of this document exceeds the maximum readable size.'
                )
            }
            inflated = slice
        } else if (meta.method === 8) {
            const cap = Math.min(MAX_ENTRY_UNCOMPRESSED_BYTES, remaining)
            try {
                const output = inflateRawSync(slice, { maxOutputLength: cap })
                inflated = new Uint8Array(output.buffer, output.byteOffset, output.byteLength)
            } catch (error) {
                const code =
                    typeof error === 'object' && error !== null && 'code' in error
                        ? String((error as { code: unknown }).code)
                        : ''
                if (code === 'ERR_BUFFER_TOO_LARGE') {
                    throw new OfficeReadError(
                        'too_large',
                        'The uncompressed document exceeds the maximum readable size.'
                    )
                }
                throw new OfficeReadError(
                    'unreadable',
                    'The document archive could not be unpacked.'
                )
            }
            if (inflated.byteLength !== meta.uncompressedSize) {
                throw new OfficeReadError(
                    'too_large',
                    'The uncompressed document size does not match its directory.'
                )
            }
        } else {
            throw new OfficeReadError(
                'unreadable',
                'This document uses an unsupported archive compression method.'
            )
        }

        if (
            inflated.byteLength >= RATIO_CHECK_MIN_UNCOMPRESSED &&
            (meta.compressedSize === 0 ||
                inflated.byteLength / meta.compressedSize > MAX_COMPRESSION_RATIO)
        ) {
            throw new OfficeReadError(
                'too_large',
                'This document has an unsafe compression ratio and cannot be read.'
            )
        }
        totalInflated += inflated.byteLength
        if (totalInflated > MAX_TOTAL_UNCOMPRESSED_BYTES) {
            throw new OfficeReadError(
                'too_large',
                'The uncompressed document exceeds the maximum readable size.'
            )
        }
        return inflated
    }

    return {
        entries: entriesList,
        readText(name: string): string | null {
            const data = readEntryBytes(name)
            return data === null ? null : utf8.decode(data)
        },
    }
}

const namedEntities: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    ensp: ' ',
    emsp: ' ',
    mdash: '\u2014',
    ndash: '\u2013',
    hellip: '\u2026',
    lsquo: '\u2018',
    rsquo: '\u2019',
    ldquo: '\u201c',
    rdquo: '\u201d',
    bull: '\u2022',
    copy: '\u00a9',
    reg: '\u00ae',
    trade: '\u2122',
    euro: '\u20ac',
    pound: '\u00a3',
    yen: '\u00a5',
    rarr: '\u2192',
    larr: '\u2190',
    eacute: '\u00e9',
    egrave: '\u00e8',
    ecirc: '\u00ea',
    agrave: '\u00e0',
    acirc: '\u00e2',
    ccedil: '\u00e7',
    ugrave: '\u00f9',
    ocirc: '\u00f4',
    uuml: '\u00fc',
    ouml: '\u00f6',
    auml: '\u00e4',
    ntilde: '\u00f1',
    szlig: '\u00df',
}

/** Single-pass entity decoder; never expands custom or recursive DTD entities. */
function decodeEntities(input: string): string {
    if (!input.includes('&')) return input
    return input.replace(
        /&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{2,10});/g,
        (full, body: string) => {
            if (body.startsWith('#x') || body.startsWith('#X')) {
                const code = Number.parseInt(body.slice(2), 16)
                return isValidCodePoint(code) ? String.fromCodePoint(code) : full
            }
            if (body.startsWith('#')) {
                const code = Number.parseInt(body.slice(1), 10)
                return isValidCodePoint(code) ? String.fromCodePoint(code) : full
            }
            return namedEntities[body.toLowerCase()] ?? full
        }
    )
}

function isValidCodePoint(code: number): boolean {
    if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff) return false
    if (code >= 0xd800 && code <= 0xdfff) return false
    return true
}

/** Local tag name without XML namespace prefix, lowercased. */
function localName(rawName: string): string {
    const colon = rawName.indexOf(':')
    return (colon === -1 ? rawName : rawName.slice(colon + 1)).toLowerCase()
}

/** Linear-time XML/HTML tag attribute reader (no quadratic regexes). */
function readAttr(attrs: string, targetName: string): string | null {
    const targetLower = targetName.toLowerCase()
    const targetLocal = localName(targetName)
    let index = 0
    const len = attrs.length
    while (index < len) {
        while (index < len && /\s/.test(attrs[index]!)) index += 1
        if (index >= len) break
        const nameStart = index
        while (index < len && !/[\s=/>]/.test(attrs[index]!)) index += 1
        const raw = attrs.slice(nameStart, index)
        while (index < len && /\s/.test(attrs[index]!)) index += 1
        if (index >= len || attrs[index] !== '=') continue
        index += 1
        while (index < len && /\s/.test(attrs[index]!)) index += 1
        if (index >= len) break
        let value = ''
        const quote = attrs[index]!
        if (quote === '"' || quote === "'") {
            index += 1
            const valStart = index
            const close = attrs.indexOf(quote, index)
            if (close === -1) {
                value = attrs.slice(valStart)
                index = len
            } else {
                value = attrs.slice(valStart, close)
                index = close + 1
            }
        } else {
            const valStart = index
            while (index < len && !/[\s/>]/.test(attrs[index]!)) index += 1
            value = attrs.slice(valStart, index)
        }
        const rawLower = raw.toLowerCase()
        if (rawLower === targetLower || localName(raw) === targetLocal) {
            return decodeEntities(value)
        }
    }
    return null
}

type XmlToken =
    | {
          readonly kind: 'open'
          readonly name: string
          readonly local: string
          readonly attrs: string
          readonly selfClosing: boolean
      }
    | { readonly kind: 'close'; readonly name: string; readonly local: string }
    | { readonly kind: 'text'; readonly value: string }

/**
 * Single-pass O(n) XML/HTML tokenizer. Skips comments (`<!--...-->`),
 * processing instructions (`<?...?>`), and DTD declarations (`<!DOCTYPE...>`),
 * and emits raw CDATA text without expanding custom entities.
 */
function* tokenizeXml(source: string): Generator<XmlToken> {
    const len = source.length
    let index = 0
    while (index < len) {
        const lt = source.indexOf('<', index)
        if (lt === -1) {
            yield { kind: 'text', value: source.slice(index) }
            return
        }
        if (lt > index) {
            yield { kind: 'text', value: source.slice(index, lt) }
        }
        if (source.startsWith('<!--', lt)) {
            const end = source.indexOf('-->', lt + 4)
            index = end === -1 ? len : end + 3
            continue
        }
        if (source.startsWith('<![CDATA[', lt)) {
            const end = source.indexOf(']]>', lt + 9)
            if (end === -1) {
                yield { kind: 'text', value: source.slice(lt + 9) }
                return
            }
            yield { kind: 'text', value: source.slice(lt + 9, end) }
            index = end + 3
            continue
        }
        if (source.startsWith('<?', lt)) {
            const end = source.indexOf('?>', lt + 2)
            index = end === -1 ? len : end + 2
            continue
        }
        if (source.startsWith('<!', lt)) {
            // Skip <!DOCTYPE ... [ ... ]> or any declaration in O(n).
            let cursor = lt + 2
            let bracketDepth = 0
            let quote = ''
            while (cursor < len) {
                const ch = source[cursor]!
                if (quote !== '') {
                    if (ch === quote) quote = ''
                } else if (ch === '"' || ch === "'") {
                    quote = ch
                } else if (ch === '[') {
                    bracketDepth += 1
                } else if (ch === ']') {
                    if (bracketDepth > 0) bracketDepth -= 1
                } else if (ch === '>' && bracketDepth === 0) {
                    cursor += 1
                    break
                }
                cursor += 1
            }
            index = cursor
            continue
        }

        // Find end of tag `>` respecting quoted attribute values.
        let cursor = lt + 1
        let quote = ''
        while (cursor < len) {
            const ch = source[cursor]!
            if (quote !== '') {
                if (ch === quote) quote = ''
            } else if (ch === '"' || ch === "'") {
                quote = ch
            } else if (ch === '>') {
                break
            }
            cursor += 1
        }
        if (cursor >= len) return
        const inside = source.slice(lt + 1, cursor).trim()
        index = cursor + 1
        if (inside.length === 0) continue

        if (inside.startsWith('/')) {
            const rawName = inside.slice(1).trim().split(/\s+/)[0] ?? ''
            if (rawName.length > 0) {
                yield { kind: 'close', name: rawName, local: localName(rawName) }
            }
            continue
        }

        const selfClosing = inside.endsWith('/')
        const body = selfClosing ? inside.slice(0, -1).trimEnd() : inside
        let nameEnd = 0
        while (nameEnd < body.length && !/\s/.test(body[nameEnd]!)) nameEnd += 1
        const rawName = body.slice(0, nameEnd)
        if (rawName.length === 0) continue
        const attrs = body.slice(nameEnd)
        yield {
            kind: 'open',
            name: rawName,
            local: localName(rawName),
            attrs,
            selfClosing,
        }
    }
}

function clampText(text: string): string {
    return text.length > MAX_EXTRACTED_CHARS ? text.slice(0, MAX_EXTRACTED_CHARS) : text
}

function formatMarkdownTable(rows: readonly (readonly string[])[]): string {
    const nonEmpty = rows.filter(row => row.some(cell => cell.trim() !== ''))
    if (nonEmpty.length === 0) return ''
    const width = Math.max(...nonEmpty.map(row => row.length))
    if (width === 0) return ''
    const escapeCell = (value: string) =>
        value
            .replace(/\|/g, '\\|')
            .replace(/\s*\n+\s*/g, ' ')
            .trim()
    const padRow = (row: readonly string[]) => {
        const cells: string[] = []
        for (let index = 0; index < width; index += 1) {
            cells.push(escapeCell(row[index] ?? ''))
        }
        return `| ${cells.join(' | ')} |`
    }
    const header = padRow(nonEmpty[0]!)
    const separator = `| ${Array.from({ length: width }, () => '---').join(' | ')} |`
    const body = nonEmpty.slice(1).map(padRow)
    return [header, separator, ...body].join('\n')
}

function extractDocxBlocks(xml: string): string[] {
    const blocks: string[] = []
    let totalChars = 0
    let deletedDepth = 0
    let tableDepth = 0
    let currentTable: string[][] = []
    let currentRow: string[] | null = null
    let currentCell: string[] | null = null
    let inParagraph = false
    let inText = false
    let headingLevel = 0
    let paraParts: string[] = []

    const pushBlock = (text: string) => {
        if (text === '' || totalChars >= MAX_EXTRACTED_CHARS) return
        blocks.push(text)
        totalChars += text.length
    }

    for (const token of tokenizeXml(xml)) {
        if (totalChars >= MAX_EXTRACTED_CHARS) break
        if (token.kind === 'open') {
            if (token.local === 'del' || token.local === 'deltext') {
                if (!token.selfClosing) deletedDepth += 1
                continue
            }
            if (deletedDepth > 0) continue

            if (token.local === 'tbl' && !token.selfClosing) {
                tableDepth += 1
                if (tableDepth === 1) currentTable = []
            } else if (token.local === 'tr' && tableDepth === 1 && !token.selfClosing) {
                currentRow = []
            } else if (token.local === 'tc' && tableDepth === 1 && !token.selfClosing) {
                currentCell = []
            } else if (token.local === 'p' && !token.selfClosing) {
                inParagraph = true
                headingLevel = 0
                paraParts = []
            } else if (token.local === 'pstyle' && inParagraph) {
                const val = readAttr(token.attrs, 'val') ?? ''
                const heading = /^(?:Heading|Titre|Overskrift|Title)(\d)?$/i.exec(val)
                if (heading !== null) {
                    headingLevel = heading[1] ? Math.min(6, Math.max(1, Number(heading[1]))) : 1
                }
            } else if (token.local === 't' && inParagraph && !token.selfClosing) {
                inText = true
            } else if (token.local === 'tab' && inParagraph) {
                paraParts.push('\t')
            } else if ((token.local === 'br' || token.local === 'cr') && inParagraph) {
                paraParts.push('\n')
            }
        } else if (token.kind === 'close') {
            if (token.local === 'del' || token.local === 'deltext') {
                if (deletedDepth > 0) deletedDepth -= 1
                continue
            }
            if (deletedDepth > 0) continue

            if (token.local === 't') {
                inText = false
            } else if (token.local === 'p' && inParagraph) {
                inParagraph = false
                inText = false
                const text = paraParts.join('').trim()
                if (text !== '') {
                    if (tableDepth >= 1 && currentCell !== null) {
                        currentCell.push(text)
                    } else {
                        pushBlock(headingLevel > 0 ? `${'#'.repeat(headingLevel)} ${text}` : text)
                    }
                }
            } else if (token.local === 'tc' && tableDepth === 1 && currentCell !== null) {
                currentRow?.push(currentCell.join(' '))
                currentCell = null
            } else if (token.local === 'tr' && tableDepth === 1 && currentRow !== null) {
                if (currentRow.length > 0) currentTable.push(currentRow)
                currentRow = null
            } else if (token.local === 'tbl' && tableDepth > 0) {
                if (tableDepth === 1) {
                    pushBlock(formatMarkdownTable(currentTable))
                    currentTable = []
                }
                tableDepth -= 1
            }
        } else if (token.kind === 'text' && inText && deletedDepth === 0) {
            paraParts.push(decodeEntities(token.value))
        }
    }
    return blocks
}

function readDocx(bytes: Uint8Array): OfficeExtractionResult {
    const zip = openZipArchive(bytes)
    const main = zip.readText('word/document.xml')
    if (main === null) {
        throw new OfficeReadError('unreadable', 'The Word document is missing its main content.')
    }
    const blocks = extractDocxBlocks(main)
    for (const extra of ['word/footnotes.xml', 'word/endnotes.xml']) {
        const xml = zip.readText(extra)
        if (xml !== null) {
            const notes = extractDocxBlocks(xml)
            if (notes.length > 0) blocks.push(...notes)
        }
    }
    return { kind: 'text', text: clampText(blocks.join('\n\n')) }
}

function columnLettersToIndex(letters: string): number {
    let result = 0
    for (let index = 0; index < letters.length; index += 1) {
        const code = letters.charCodeAt(index) - 64
        if (code < 1 || code > 26) return -1
        result = result * 26 + code
    }
    return result - 1
}

function parseSharedStrings(xml: string | null): string[] {
    if (xml === null) return []
    const strings: string[] = []
    let inSi = false
    let inT = false
    let parts: string[] = []
    for (const token of tokenizeXml(xml)) {
        if (token.kind === 'open') {
            if (token.local === 'si' && !token.selfClosing) {
                inSi = true
                parts = []
            } else if (token.local === 't' && inSi && !token.selfClosing) {
                inT = true
            }
        } else if (token.kind === 'close') {
            if (token.local === 't') inT = false
            else if (token.local === 'si' && inSi) {
                inSi = false
                inT = false
                strings.push(parts.join(''))
            }
        } else if (token.kind === 'text' && inT) {
            parts.push(decodeEntities(token.value))
        }
    }
    return strings
}

function resolveRelativeZipPath(baseDir: string, target: string): string {
    const cleanTarget = target.replace(/\\/g, '/')
    if (cleanTarget.startsWith('/')) return cleanTarget.slice(1)
    const segments = [...baseDir.split('/').filter(Boolean), ...cleanTarget.split('/')]
    const resolved: string[] = []
    for (const segment of segments) {
        if (segment === '' || segment === '.') continue
        if (segment === '..') resolved.pop()
        else resolved.push(segment)
    }
    return resolved.join('/')
}

function readXlsx(bytes: Uint8Array): OfficeExtractionResult {
    const zip = openZipArchive(bytes)
    const workbookXml = zip.readText('xl/workbook.xml')
    if (workbookXml === null) {
        throw new OfficeReadError('unreadable', 'The Excel workbook is missing xl/workbook.xml.')
    }
    const relsXml = zip.readText('xl/_rels/workbook.xml.rels')
    const relTargets = new Map<string, string>()
    if (relsXml !== null) {
        for (const token of tokenizeXml(relsXml)) {
            if (token.kind === 'open' && token.local === 'relationship') {
                const id = readAttr(token.attrs, 'Id')
                const target = readAttr(token.attrs, 'Target')
                if (id !== null && target !== null) {
                    relTargets.set(id, resolveRelativeZipPath('xl', target))
                }
            }
        }
    }

    const sheetSpecs: { title: string; path: string }[] = []
    for (const token of tokenizeXml(workbookXml)) {
        if (token.kind === 'open' && token.local === 'sheet') {
            const title = readAttr(token.attrs, 'name') ?? `Sheet ${sheetSpecs.length + 1}`
            const relId = readAttr(token.attrs, 'r:id') ?? readAttr(token.attrs, 'id')
            const target = relId !== null ? relTargets.get(relId) : undefined
            const path = target ?? `xl/worksheets/sheet${sheetSpecs.length + 1}.xml`
            sheetSpecs.push({ title, path })
        }
    }
    if (sheetSpecs.length === 0) {
        throw new OfficeReadError('unreadable', 'The Excel workbook contains no sheets.')
    }

    const sharedStrings = parseSharedStrings(zip.readText('xl/sharedStrings.xml'))
    const sheets: { title: string; rows: string[] }[] = []
    let totalCells = 0
    let totalChars = 0

    for (const spec of sheetSpecs) {
        if (totalCells >= MAX_TOTAL_CELLS || totalChars >= MAX_EXTRACTED_CHARS) break
        const xml = zip.readText(spec.path)
        if (xml === null) continue
        const rows: string[] = []
        let inRow = false
        let cells: string[] = []
        let nextCol = 0
        let inCell = false
        let cellCol = 0
        let cellType = ''
        let inV = false
        let inT = false
        let cellParts: string[] = []

        for (const token of tokenizeXml(xml)) {
            if (
                rows.length >= MAX_SHEET_ROWS ||
                totalCells >= MAX_TOTAL_CELLS ||
                totalChars >= MAX_EXTRACTED_CHARS
            ) {
                break
            }
            if (token.kind === 'open') {
                if (token.local === 'row' && !token.selfClosing) {
                    inRow = true
                    cells = []
                    nextCol = 0
                } else if (token.local === 'c' && inRow) {
                    const ref = readAttr(token.attrs, 'r')
                    let colIndex = nextCol
                    if (ref !== null) {
                        const letters = /^([A-Z]+)\d+$/i.exec(ref)
                        if (letters !== null) {
                            const parsed = columnLettersToIndex(letters[1]!.toUpperCase())
                            if (parsed >= 0) colIndex = parsed
                        }
                    }
                    nextCol = colIndex + 1
                    cellCol = colIndex
                    cellType = readAttr(token.attrs, 't') ?? ''
                    cellParts = []
                    inCell = !token.selfClosing && colIndex < MAX_SHEET_COLUMNS
                    inV = false
                    inT = false
                } else if (inCell && token.local === 'v' && !token.selfClosing) {
                    inV = true
                } else if (inCell && token.local === 't' && !token.selfClosing) {
                    inT = true
                }
            } else if (token.kind === 'close') {
                if (token.local === 'v') inV = false
                else if (token.local === 't') inT = false
                else if (token.local === 'c' && inCell) {
                    inCell = false
                    inV = false
                    inT = false
                    const raw = cellParts.join('')
                    let value = ''
                    if (cellType === 'inlineStr') {
                        value = raw
                    } else if (cellType === 's') {
                        const idx = Number.parseInt(raw, 10)
                        value = Number.isInteger(idx) && idx >= 0 ? (sharedStrings[idx] ?? '') : ''
                    } else if (cellType === 'b') {
                        value = raw === '1' ? 'TRUE' : 'FALSE'
                    } else {
                        value = raw
                    }
                    value = value.replace(/[\r\n\t]+/g, ' ').trim()
                    if (value !== '') {
                        while (cells.length < cellCol) cells.push('')
                        cells[cellCol] = value
                        totalCells += 1
                    }
                } else if (token.local === 'row' && inRow) {
                    inRow = false
                    if (cells.length > 0) {
                        const line = cells.join('\t')
                        const remaining = MAX_EXTRACTED_CHARS - totalChars
                        if (remaining <= 0) break
                        const kept = line.length <= remaining ? line : line.slice(0, remaining)
                        rows.push(kept)
                        totalChars += kept.length
                    }
                }
            } else if (token.kind === 'text' && inCell && (inV || inT)) {
                cellParts.push(decodeEntities(token.value))
            }
        }
        if (rows.length > 0) sheets.push({ title: spec.title, rows })
    }

    return { kind: 'sheets', sheets }
}

function extractDrawingText(xml: string): string[] {
    const paragraphs: string[] = []
    let inP = false
    let inT = false
    let parts: string[] = []
    for (const token of tokenizeXml(xml)) {
        if (token.kind === 'open') {
            if (token.local === 'p' && !token.selfClosing) {
                inP = true
                parts = []
            } else if (token.local === 't' && inP && !token.selfClosing) {
                inT = true
            } else if (token.local === 'br' && inP) {
                parts.push('\n')
            }
        } else if (token.kind === 'close') {
            if (token.local === 't') inT = false
            else if (token.local === 'p' && inP) {
                inP = false
                inT = false
                const text = parts.join('').trim()
                if (text !== '') paragraphs.push(text)
            }
        } else if (token.kind === 'text' && inT) {
            parts.push(decodeEntities(token.value))
        }
    }
    return paragraphs
}

function readPptx(bytes: Uint8Array): OfficeExtractionResult {
    const zip = openZipArchive(bytes)
    const slideEntries = zip.entries
        .map(entry => {
            const match = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(entry.name)
            return match === null
                ? null
                : { name: entry.name, number: Number.parseInt(match[1]!, 10) }
        })
        .filter((item): item is { name: string; number: number } => item !== null)
        .sort((a, b) => a.number - b.number)

    if (slideEntries.length === 0) {
        throw new OfficeReadError('unreadable', 'The presentation contains no readable slides.')
    }

    const sections: string[] = []
    let totalChars = 0
    for (const slide of slideEntries) {
        if (totalChars >= MAX_EXTRACTED_CHARS) break
        const xml = zip.readText(slide.name)
        if (xml === null) continue
        const lines = extractDrawingText(xml)
        const notesXml = zip.readText(`ppt/notesSlides/notesSlide${slide.number}.xml`)
        const notes = notesXml === null ? [] : extractDrawingText(notesXml)
        if (lines.length === 0 && notes.length === 0) continue
        const parts = [`## Slide ${slide.number}`, ...lines]
        if (notes.length > 0) parts.push(...notes)
        const section = parts.join('\n\n')
        sections.push(section)
        totalChars += section.length
    }
    return { kind: 'text', text: clampText(sections.join('\n\n')) }
}

function readOdt(bytes: Uint8Array): OfficeExtractionResult {
    const zip = openZipArchive(bytes)
    const content = zip.readText('content.xml')
    if (content === null) {
        throw new OfficeReadError('unreadable', 'The OpenDocument file is missing content.xml.')
    }
    const blocks: string[] = []
    let totalChars = 0
    let tableDepth = 0
    let currentTable: string[][] = []
    let currentRow: string[] | null = null
    let inCell = false
    let cellRepeat = 1
    let cellParagraphs: string[] = []
    let inBlock: 'p' | 'h' | null = null
    let headingLevel = 1
    let parts: string[] = []

    const pushBlock = (text: string) => {
        if (text === '' || totalChars >= MAX_EXTRACTED_CHARS) return
        blocks.push(text)
        totalChars += text.length
    }

    for (const token of tokenizeXml(content)) {
        if (totalChars >= MAX_EXTRACTED_CHARS) break
        if (token.kind === 'open') {
            if (token.local === 'table' && !token.selfClosing) {
                tableDepth += 1
                if (tableDepth === 1) currentTable = []
            } else if (token.local === 'table-row' && tableDepth === 1 && !token.selfClosing) {
                currentRow = []
            } else if (token.local === 'table-cell' && tableDepth === 1) {
                cellRepeat = Math.min(
                    MAX_SHEET_COLUMNS,
                    Math.max(
                        1,
                        Number.parseInt(
                            readAttr(token.attrs, 'number-columns-repeated') ?? '1',
                            10
                        ) || 1
                    )
                )
                if (token.selfClosing) {
                    if (cellRepeat <= 16 && currentRow !== null) {
                        for (
                            let r = 0;
                            r < cellRepeat && currentRow.length < MAX_SHEET_COLUMNS;
                            r += 1
                        ) {
                            currentRow.push('')
                        }
                    }
                } else {
                    inCell = true
                    cellParagraphs = []
                }
            } else if (token.local === 'h' && !token.selfClosing) {
                inBlock = 'h'
                headingLevel = Math.min(
                    6,
                    Math.max(
                        1,
                        Number.parseInt(readAttr(token.attrs, 'outline-level') ?? '1', 10) || 1
                    )
                )
                parts = []
            } else if (token.local === 'p' && !token.selfClosing) {
                inBlock = 'p'
                parts = []
            } else if (inBlock !== null && token.local === 'tab') {
                parts.push('\t')
            } else if (inBlock !== null && token.local === 'line-break') {
                parts.push('\n')
            } else if (inBlock !== null && token.local === 's') {
                const count = Number.parseInt(readAttr(token.attrs, 'c') ?? '1', 10)
                parts.push(
                    ' '.repeat(Number.isInteger(count) && count > 0 ? Math.min(count, 32) : 1)
                )
            }
        } else if (token.kind === 'close') {
            if ((token.local === 'p' || token.local === 'h') && inBlock === token.local) {
                const text = parts.join('').trim()
                if (text !== '') {
                    if (tableDepth >= 1 && inCell) {
                        cellParagraphs.push(text)
                    } else {
                        pushBlock(inBlock === 'h' ? `${'#'.repeat(headingLevel)} ${text}` : text)
                    }
                }
                inBlock = null
            } else if (token.local === 'table-cell' && tableDepth === 1 && inCell) {
                const text = cellParagraphs.join(' ')
                if (currentRow !== null && !(text === '' && cellRepeat > 16)) {
                    for (
                        let r = 0;
                        r < cellRepeat && currentRow.length < MAX_SHEET_COLUMNS;
                        r += 1
                    ) {
                        currentRow.push(text)
                    }
                }
                inCell = false
            } else if (token.local === 'table-row' && tableDepth === 1 && currentRow !== null) {
                while (currentRow.length > 0 && currentRow[currentRow.length - 1] === '') {
                    currentRow.pop()
                }
                if (currentRow.length > 0) currentTable.push(currentRow)
                currentRow = null
            } else if (token.local === 'table' && tableDepth > 0) {
                if (tableDepth === 1) {
                    pushBlock(formatMarkdownTable(currentTable))
                    currentTable = []
                }
                tableDepth -= 1
            }
        } else if (token.kind === 'text' && inBlock !== null) {
            parts.push(decodeEntities(token.value))
        }
    }
    return { kind: 'text', text: clampText(blocks.join('\n\n')) }
}

function readOds(bytes: Uint8Array): OfficeExtractionResult {
    const zip = openZipArchive(bytes)
    const content = zip.readText('content.xml')
    if (content === null) {
        throw new OfficeReadError(
            'unreadable',
            'The OpenDocument spreadsheet is missing content.xml.'
        )
    }
    const sheets: { title: string; rows: string[] }[] = []
    let totalCells = 0
    let totalChars = 0

    let inTable = false
    let tableTitle = ''
    let rows: string[] = []
    let inRow = false
    let rowRepeatRaw = 1
    let rowCells: string[] = []
    let inCell = false
    let colRepeatRaw = 1
    let cellParts: string[] = []

    for (const token of tokenizeXml(content)) {
        if (totalCells >= MAX_TOTAL_CELLS || totalChars >= MAX_EXTRACTED_CHARS) break
        if (token.kind === 'open') {
            if (token.local === 'table' && !token.selfClosing) {
                inTable = true
                tableTitle = readAttr(token.attrs, 'name') ?? `Sheet ${sheets.length + 1}`
                rows = []
            } else if (token.local === 'table-row' && inTable && !token.selfClosing) {
                if (rows.length >= MAX_SHEET_ROWS) continue
                inRow = true
                rowRepeatRaw =
                    Number.parseInt(readAttr(token.attrs, 'number-rows-repeated') ?? '1', 10) || 1
                rowCells = []
            } else if (token.local === 'table-cell' && inRow) {
                colRepeatRaw =
                    Number.parseInt(readAttr(token.attrs, 'number-columns-repeated') ?? '1', 10) ||
                    1
                if (token.selfClosing) {
                    const advance = Math.min(colRepeatRaw, MAX_SHEET_COLUMNS - rowCells.length)
                    for (let r = 0; r < advance; r += 1) rowCells.push('')
                } else {
                    inCell = true
                    cellParts = []
                }
            } else if (inCell && token.local === 'tab') {
                cellParts.push(' ')
            } else if (inCell && token.local === 'line-break') {
                cellParts.push(' ')
            } else if (inCell && token.local === 's') {
                cellParts.push(' ')
            }
        } else if (token.kind === 'close') {
            if (token.local === 'table-cell' && inCell) {
                inCell = false
                const text = cellParts
                    .join('')
                    .replace(/[\r\n\t]+/g, ' ')
                    .trim()
                const repeat = Math.min(colRepeatRaw, MAX_SHEET_COLUMNS - rowCells.length)
                for (let r = 0; r < repeat; r += 1) {
                    rowCells.push(text)
                }
            } else if (token.local === 'table-row' && inRow) {
                inRow = false
                while (rowCells.length > 0 && rowCells[rowCells.length - 1] === '') rowCells.pop()
                if (rowCells.length === 0) continue
                const line = rowCells.join('\t')
                const nonEmptyInRow = rowCells.filter(cell => cell !== '').length
                const maxByRows = Math.min(
                    rowRepeatRaw,
                    MAX_ODS_ROW_REPEAT,
                    MAX_SHEET_ROWS - rows.length
                )
                for (let r = 0; r < maxByRows; r += 1) {
                    if (totalCells >= MAX_TOTAL_CELLS || totalChars >= MAX_EXTRACTED_CHARS) break
                    const remaining = MAX_EXTRACTED_CHARS - totalChars
                    const kept = line.length <= remaining ? line : line.slice(0, remaining)
                    rows.push(kept)
                    totalChars += kept.length
                    totalCells += Math.max(1, nonEmptyInRow)
                }
            } else if (token.local === 'table' && inTable) {
                inTable = false
                if (rows.length > 0) sheets.push({ title: tableTitle, rows })
            }
        } else if (token.kind === 'text' && inCell) {
            cellParts.push(decodeEntities(token.value))
        }
    }
    return { kind: 'sheets', sheets }
}

function readOdp(bytes: Uint8Array): OfficeExtractionResult {
    const zip = openZipArchive(bytes)
    const content = zip.readText('content.xml')
    if (content === null) {
        throw new OfficeReadError(
            'unreadable',
            'The OpenDocument presentation is missing content.xml.'
        )
    }
    const sections: string[] = []
    let totalChars = 0
    let slideNumber = 0
    let inPage = false
    let pageName: string | null = null
    let lines: string[] = []
    let inTextBlock = false
    let parts: string[] = []

    for (const token of tokenizeXml(content)) {
        if (totalChars >= MAX_EXTRACTED_CHARS) break
        if (token.kind === 'open') {
            if (token.local === 'page' && !token.selfClosing) {
                inPage = true
                slideNumber += 1
                pageName = readAttr(token.attrs, 'name')
                lines = []
            } else if (
                inPage &&
                (token.local === 'p' || token.local === 'h') &&
                !token.selfClosing
            ) {
                inTextBlock = true
                parts = []
            } else if (inTextBlock && token.local === 's') {
                parts.push(' ')
            } else if (inTextBlock && token.local === 'line-break') {
                parts.push('\n')
            }
        } else if (token.kind === 'close') {
            if ((token.local === 'p' || token.local === 'h') && inTextBlock) {
                inTextBlock = false
                const text = parts.join('').trim()
                if (text !== '') lines.push(text)
            } else if (token.local === 'page' && inPage) {
                inPage = false
                if (lines.length > 0) {
                    const heading =
                        pageName && !/^page\d+$/i.test(pageName) ? pageName : `Slide ${slideNumber}`
                    const section = `## ${heading}\n\n${lines.join('\n\n')}`
                    sections.push(section)
                    totalChars += section.length
                }
            }
        } else if (token.kind === 'text' && inTextBlock) {
            parts.push(decodeEntities(token.value))
        }
    }
    return { kind: 'text', text: clampText(sections.join('\n\n')) }
}

const htmlSkipTags = new Set(['script', 'style', 'noscript', 'svg', 'template', 'head'])
const htmlBlockCloseTags = new Set([
    'p',
    'div',
    'section',
    'article',
    'blockquote',
    'pre',
    'ul',
    'ol',
    'table',
    'header',
    'footer',
    'main',
])

/** Linear-time O(n) HTML-to-Markdown converter; unclosed skip tags discard through EOF. */
function htmlToMarkdown(html: string): string {
    const out: string[] = []
    let totalChars = 0
    let skipTag: string | null = null
    let skipDepth = 0
    let headingLevel = 0
    let headingParts: string[] = []
    let inListItem = false
    let listItemParts: string[] = []

    const append = (chunk: string) => {
        if (chunk === '' || totalChars >= MAX_EXTRACTED_CHARS) return
        out.push(chunk)
        totalChars += chunk.length
    }

    for (const token of tokenizeXml(html)) {
        if (totalChars >= MAX_EXTRACTED_CHARS) break
        if (token.kind === 'open') {
            if (skipTag !== null) {
                if (token.local === skipTag && !token.selfClosing) skipDepth += 1
                continue
            }
            if (htmlSkipTags.has(token.local)) {
                if (!token.selfClosing) {
                    skipTag = token.local
                    skipDepth = 1
                }
                continue
            }
            if (token.local === 'br') {
                if (headingLevel > 0) headingParts.push(' ')
                else if (inListItem) listItemParts.push(' ')
                else append('\n')
            } else if (/^h[1-6]$/.test(token.local) && !token.selfClosing) {
                headingLevel = Number(token.local[1])
                headingParts = []
            } else if (token.local === 'li' && !token.selfClosing) {
                inListItem = true
                listItemParts = []
            }
        } else if (token.kind === 'close') {
            if (skipTag !== null) {
                if (token.local === skipTag) {
                    skipDepth -= 1
                    if (skipDepth <= 0) skipTag = null
                }
                continue
            }
            if (/^h[1-6]$/.test(token.local) && headingLevel > 0) {
                const text = headingParts.join('').replace(/\s+/g, ' ').trim()
                if (text !== '') append(`\n\n${'#'.repeat(headingLevel)} ${text}\n\n`)
                headingLevel = 0
                headingParts = []
            } else if (token.local === 'li' && inListItem) {
                const text = listItemParts.join('').replace(/\s+/g, ' ').trim()
                if (text !== '') append(`\n- ${text}`)
                inListItem = false
                listItemParts = []
            } else if (token.local === 'tr') {
                append('\n')
            } else if (token.local === 'td' || token.local === 'th') {
                append('\t')
            } else if (htmlBlockCloseTags.has(token.local)) {
                append('\n\n')
            }
        } else if (token.kind === 'text' && skipTag === null) {
            const decoded = decodeEntities(token.value)
            if (headingLevel > 0) headingParts.push(decoded)
            else if (inListItem) listItemParts.push(decoded)
            else append(decoded)
        }
    }

    const lines = out
        .join('')
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map(line => line.replace(/[ \t]+$/g, '').replace(/^[ \t]+/g, ''))
    const compact: string[] = []
    let blankRun = 0
    for (const line of lines) {
        if (line === '') {
            blankRun += 1
            if (blankRun <= 1 && compact.length > 0) compact.push('')
        } else {
            blankRun = 0
            compact.push(line)
        }
    }
    return compact.join('\n').trim()
}

function safeDecodeHref(href: string): string {
    const withoutFragment = href.split('#')[0] ?? href
    try {
        return decodeURIComponent(withoutFragment)
    } catch {
        return withoutFragment
    }
}

function readEpub(bytes: Uint8Array): OfficeExtractionResult {
    const zip = openZipArchive(bytes)
    const containerXml = zip.readText('META-INF/container.xml')
    if (containerXml === null) {
        throw new OfficeReadError('unreadable', 'The EPUB file is missing META-INF/container.xml.')
    }
    let opfPath: string | null = null
    for (const token of tokenizeXml(containerXml)) {
        if (token.kind === 'open' && token.local === 'rootfile') {
            opfPath = readAttr(token.attrs, 'full-path')
            if (opfPath !== null) break
        }
    }
    if (opfPath === null) {
        throw new OfficeReadError('unreadable', 'The EPUB container does not name an OPF package.')
    }
    const opfXml = zip.readText(opfPath)
    if (opfXml === null) {
        throw new OfficeReadError('unreadable', 'The EPUB package file could not be read.')
    }
    const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : ''
    const manifest = new Map<string, string>()
    const spineIds: string[] = []
    for (const token of tokenizeXml(opfXml)) {
        if (token.kind !== 'open') continue
        if (token.local === 'item') {
            const id = readAttr(token.attrs, 'id')
            const href = readAttr(token.attrs, 'href')
            if (id !== null && href !== null) {
                manifest.set(id, resolveRelativeZipPath(opfDir, safeDecodeHref(href)))
            }
        } else if (token.local === 'itemref') {
            const idref = readAttr(token.attrs, 'idref')
            if (idref !== null) spineIds.push(idref)
        }
    }

    const chapters: string[] = []
    let totalChars = 0
    for (const idref of spineIds) {
        if (totalChars >= MAX_EXTRACTED_CHARS) break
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

function readHtml(bytes: Uint8Array): OfficeExtractionResult {
    const html = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    return { kind: 'text', text: clampText(htmlToMarkdown(html)) }
}

const rtfSkippedDestinations = new Set([
    'fonttbl',
    'colortbl',
    'stylesheet',
    'info',
    'pict',
    'object',
    'header',
    'footer',
    'headerl',
    'headerr',
    'headerf',
    'footerl',
    'footerr',
    'footerf',
    'fldinst',
    'listtable',
    'listoverridetable',
    'revtbl',
    'rsidtbl',
    'generator',
    'themedata',
    'colorschememapping',
    'datastore',
    'latentstyles',
    'xmlnstbl',
])

const win1252Decoder = new TextDecoder('windows-1252', { fatal: false })

function readRtf(bytes: Uint8Array): OfficeExtractionResult {
    const rawSource = new TextDecoder('latin1').decode(bytes)
    const source = rawSource.startsWith('\u00ef\u00bb\u00bf') ? rawSource.slice(3) : rawSource
    if (!source.trimStart().startsWith('{\\rtf')) {
        throw new OfficeReadError('unreadable', 'The file is not a valid RTF document.')
    }
    const stack: { uc: number; skip: boolean }[] = [{ uc: 1, skip: false }]
    const out: string[] = []
    let index = 0
    const length = source.length
    let outChars = 0

    while (index < length && outChars < MAX_EXTRACTED_CHARS) {
        const ch = source[index]!
        const state = stack[stack.length - 1]!
        if (ch === '{') {
            if (stack.length >= MAX_RTF_DEPTH) {
                throw new OfficeReadError('unreadable', 'The RTF document nesting is too deep.')
            }
            stack.push({ uc: state.uc, skip: state.skip })
            index += 1
            continue
        }
        if (ch === '}') {
            if (stack.length > 1) stack.pop()
            index += 1
            continue
        }
        if (ch === '\r' || ch === '\n') {
            index += 1
            continue
        }
        if (ch === '\\') {
            index += 1
            if (index >= length) break
            const next = source[index]!
            if (next === '*' && !state.skip) {
                state.skip = true
                index += 1
                continue
            }
            if (next === '\\' || next === '{' || next === '}') {
                if (!state.skip) {
                    out.push(next)
                    outChars += 1
                }
                index += 1
                continue
            }
            if (next === '~') {
                if (!state.skip) {
                    out.push(' ')
                    outChars += 1
                }
                index += 1
                continue
            }
            if (next === "'") {
                const hex = source.slice(index + 1, index + 3)
                if (/^[0-9a-fA-F]{2}$/.test(hex)) {
                    if (!state.skip) {
                        const decoded = win1252Decoder.decode(
                            new Uint8Array([Number.parseInt(hex, 16)])
                        )
                        out.push(decoded)
                        outChars += decoded.length
                    }
                    index += 3
                    continue
                }
                index += 1
                continue
            }
            if (next === '\n' || next === '\r') {
                if (!state.skip) {
                    out.push('\n')
                    outChars += 1
                }
                index += 1
                continue
            }
            const wordStart = index
            while (index < length && /[a-zA-Z]/.test(source[index]!)) index += 1
            const word = source.slice(wordStart, index)
            let param: number | null = null
            if (index < length && (source[index] === '-' || /[0-9]/.test(source[index]!))) {
                const numStart = index
                if (source[index] === '-') index += 1
                while (index < length && /[0-9]/.test(source[index]!)) index += 1
                param = Number.parseInt(source.slice(numStart, index), 10)
            }
            if (index < length && source[index] === ' ') index += 1

            // Skip raw binary payload bytes (`\binN`) so binary bytes cannot break group nesting.
            if (word === 'bin' && param !== null && param > 0) {
                index = Math.min(length, index + param)
                continue
            }
            if (rtfSkippedDestinations.has(word)) {
                state.skip = true
                continue
            }
            if (word === 'uc' && param !== null && param >= 0) {
                state.uc = Math.min(param, 8)
                continue
            }
            if (state.skip) continue
            if (word === 'par' || word === 'line' || word === 'row') {
                out.push('\n')
                outChars += 1
            } else if (word === 'tab' || word === 'cell') {
                out.push('\t')
                outChars += 1
            } else if (word === 'emdash') {
                out.push('\u2014')
                outChars += 1
            } else if (word === 'endash') {
                out.push('\u2013')
                outChars += 1
            } else if (word === 'lquote') {
                out.push('\u2018')
                outChars += 1
            } else if (word === 'rquote') {
                out.push('\u2019')
                outChars += 1
            } else if (word === 'ldblquote') {
                out.push('\u201c')
                outChars += 1
            } else if (word === 'rdblquote') {
                out.push('\u201d')
                outChars += 1
            } else if (word === 'u' && param !== null) {
                const code = param < 0 ? param + 65_536 : param
                if (isValidCodePoint(code)) {
                    out.push(String.fromCodePoint(code))
                    outChars += 1
                }
                for (let skipped = 0; skipped < state.uc && index < length; skipped += 1) {
                    if (source[index] === '\\' && source[index + 1] === "'") index += 4
                    else if (source[index] === '{' || source[index] === '}') break
                    else index += 1
                }
            }
            continue
        }
        if (!state.skip) {
            out.push(ch)
            outChars += 1
        }
        index += 1
    }

    const text = out
        .join('')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    return { kind: 'text', text: clampText(text) }
}

export function extractOfficeDocument(
    format: OfficeFormat,
    bytes: Uint8Array
): OfficeExtractionResult {
    switch (format) {
        case 'docx':
            return readDocx(bytes)
        case 'xlsx':
            return readXlsx(bytes)
        case 'pptx':
            return readPptx(bytes)
        case 'odt':
            return readOdt(bytes)
        case 'ods':
            return readOds(bytes)
        case 'odp':
            return readOdp(bytes)
        case 'epub':
            return readEpub(bytes)
        case 'html':
            return readHtml(bytes)
        case 'rtf':
            return readRtf(bytes)
    }
}
