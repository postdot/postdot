import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { ProjectSourceLimits } from '@postdot/core'
import type { MediaAssetStore, UpsertSourceDocumentInput } from '@postdot/db'
import type { MediaStore } from '@postdot/media'

/**
 * Reads a file into Markdown reading copies. Supports plain text, Markdown,
 * CSV, and PDF (via `unpdf`, MIT, pure JS in a subprocess).
 *
 * A long file becomes several documents, each within the per-document limit
 * and all together within the per-source limit: a PDF by page ranges, text at
 * headings and paragraphs, rows with their header repeated. Beyond the
 * per-source limit the file is read in part.
 */

export class FileSourceError extends Error {
    constructor(
        readonly code:
            | 'not_found'
            | 'unsupported'
            | 'too_large'
            | 'unreadable'
            | 'empty'
            | 'no_text',
        message: string
    ) {
        super(message)
        this.name = 'FileSourceError'
    }
}

export interface FileDocumentPart {
    readonly path: string
    readonly title: string
    readonly body: string
}

export interface FileReadResult {
    readonly documents: FileDocumentPart[]
    readonly partial: boolean
}

interface PartBase {
    readonly path: string
    readonly title: string
}

const textMimeTypes = new Set(['text/plain', 'text/markdown', 'text/x-markdown', 'text/csv'])
const textExtensions = new Set(['.txt', '.md', '.markdown', '.csv'])

/** How long one PDF extraction may run in its worker, in milliseconds. */
const pdfTimeoutMs = 60_000
/** Worker memory ceiling in KiB, on a server that may have only 1 GB. */
const pdfMaxRssKb = 512 * 1024

function extOf(filename: string): string {
    const lower = filename.toLowerCase()
    const dot = lower.lastIndexOf('.')
    return dot === -1 ? '' : lower.slice(dot)
}

type FileFormat = 'pdf' | 'text' | 'csv'

function fileFormat(filename: string, contentType: string): FileFormat {
    const mime = contentType.split(';')[0]!.trim().toLowerCase()
    const ext = extOf(filename)
    if (mime === 'application/pdf' || ext === '.pdf') return 'pdf'
    if (mime === 'text/csv' || ext === '.csv') return 'csv'
    if (textMimeTypes.has(mime) || textExtensions.has(ext)) return 'text'
    throw new FileSourceError(
        'unsupported',
        'Only text, Markdown, CSV, and PDF files can be read as sources.'
    )
}

const defaultWorkerSourcePath = fileURLToPath(new URL('./pdf-text-worker.ts', import.meta.url))

/**
 * How to run the PDF worker: the bundled `worker.js` shipped beside the
 * server binary, or the TypeScript source while running from source. Null
 * where Bun is absent, which falls back to reading in this process.
 */
function pdfWorkerCommand(): readonly string[] | null {
    if (process.env.POSTDOT_PDF_WORKER_DIR === 'off') return null
    const bun = Bun.which('bun')
    if (bun === null) return null
    const directory = process.env.POSTDOT_PDF_WORKER_DIR
    const program = resolve(
        directory === undefined ? defaultWorkerSourcePath : join(directory, 'worker.js')
    )
    return existsSync(program) ? [bun, program] : null
}

async function readProcessRssKb(pid: number): Promise<number> {
    try {
        const status = await readFile(`/proc/${pid}/status`, 'utf8')
        const match = /^VmRSS:\s+(\d+)\s+kB$/m.exec(status)
        return match === null ? 0 : Number.parseInt(match[1]!, 10)
    } catch {
        return 0
    }
}

function abortedError(): Error {
    const error = new Error('Reading this file took too long.')
    error.name = 'AbortError'
    return error
}

/** One PDF at a time: a 1 GB server cannot hold two extractions at once. */
let pdfQueue: Promise<unknown> = Promise.resolve()

function extractPdfPages(bytes: Uint8Array, signal?: AbortSignal): Promise<string[]> {
    const task = pdfQueue.then(
        () => extractPdfPagesNow(bytes, signal),
        () => extractPdfPagesNow(bytes, signal)
    )
    pdfQueue = task.catch(() => undefined)
    return task
}

async function extractPdfPagesNow(bytes: Uint8Array, signal?: AbortSignal): Promise<string[]> {
    if (signal?.aborted === true) throw abortedError()
    const command = pdfWorkerCommand()
    if (command === null) {
        // No worker on this installation: read here, with the same time limit
        // as a race. The extraction itself cannot be stopped, only abandoned.
        const { extractText } = await import('unpdf')
        let timer: ReturnType<typeof setTimeout> | undefined
        const limit = new Promise<never>((_resolve, reject) => {
            timer = setTimeout(
                () => reject(new FileSourceError('unreadable', 'Reading this file took too long.')),
                pdfTimeoutMs
            )
            signal?.addEventListener('abort', () => reject(abortedError()), { once: true })
        })
        try {
            const result = await Promise.race([
                extractText(new Uint8Array(bytes), { mergePages: false }),
                limit,
            ])
            return Array.isArray(result.text) ? result.text : [result.text]
        } catch (error) {
            if (
                error instanceof FileSourceError ||
                (error instanceof Error && error.name === 'AbortError')
            )
                throw error
            throw new FileSourceError('unreadable', 'The PDF file could not be read as text.')
        } finally {
            if (timer !== undefined) clearTimeout(timer)
        }
    }
    const emptyCwd = mkdtempSync(join(tmpdir(), 'postdot-pdf-'))
    const proc = Bun.spawn([...command], {
        cwd: emptyCwd,
        stdin: new Blob([new Uint8Array(bytes)]),
        stdout: 'pipe',
        stderr: 'pipe',
        env: { PATH: '/usr/bin:/bin', HOME: emptyCwd, LANG: 'C.UTF-8' },
    })
    let timedOut = false
    let memoryExceeded = false
    const killChild = () => {
        try {
            proc.kill(9)
        } catch {
            // Already exited
        }
    }
    const timer = setTimeout(() => {
        timedOut = true
        killChild()
    }, pdfTimeoutMs)
    const onAbort = () => {
        timedOut = true
        killChild()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const rssInterval = setInterval(() => {
        void readProcessRssKb(proc.pid).then(rss => {
            if (rss > pdfMaxRssKb) {
                memoryExceeded = true
                killChild()
            }
        })
    }, 50)
    try {
        const raw = await new Response(proc.stdout).text()
        await proc.exited
        if (memoryExceeded)
            throw new FileSourceError('too_large', 'This file is too large to read.')
        if (timedOut) throw new FileSourceError('unreadable', 'Reading this file took too long.')
        if (proc.exitCode !== 0)
            throw new FileSourceError('unreadable', 'The PDF file could not be read as text.')
        const data = JSON.parse(raw) as { pages?: unknown }
        if (!Array.isArray(data.pages) || !data.pages.every(page => typeof page === 'string'))
            throw new FileSourceError('unreadable', 'The PDF file could not be read as text.')
        return data.pages
    } catch (error) {
        if (error instanceof FileSourceError) throw error
        throw new FileSourceError('unreadable', 'The PDF file could not be read as text.')
    } finally {
        clearTimeout(timer)
        clearInterval(rssInterval)
        signal?.removeEventListener('abort', onAbort)
        killChild()
        try {
            rmSync(emptyCwd, { recursive: true, force: true })
        } catch {
            // Ignore cleanup race
        }
    }
}

interface RawPart {
    readonly body: string
    readonly label: string
    readonly suffix: string
}

/** Collects parts within the per-source and per-document-count limits. */
class PartBudget {
    readonly parts: RawPart[] = []
    private chars = 0
    partial = false

    constructor(private readonly limits: ProjectSourceLimits) {}

    /** Adds one part, cutting it back to the room that is left. False when nothing more fits. */
    add(body: string, label: string, suffix: string): boolean {
        const room = this.limits.maxCharsPerSource - this.chars
        if (this.parts.length >= this.limits.maxDocumentsPerSource || room < 100) {
            this.partial = true
            return false
        }
        const kept = body.length <= room ? body : body.slice(0, room)
        if (kept.length < body.length) this.partial = true
        this.parts.push({ body: kept, label, suffix })
        this.chars += kept.length
        return kept.length === body.length
    }
}

/** Cuts one long piece at a word or line boundary near the limit. */
function hardSplit(piece: string, perDoc: number): string[] {
    const chunks: string[] = []
    let rest = piece
    while (rest.length > perDoc) {
        let cut = Math.max(rest.lastIndexOf('\n', perDoc), rest.lastIndexOf(' ', perDoc))
        if (cut <= perDoc / 2) cut = perDoc
        chunks.push(rest.slice(0, cut).trimEnd())
        rest = rest.slice(cut).trimStart()
    }
    if (rest !== '') chunks.push(rest)
    return chunks
}

function namedParts(raw: readonly RawPart[], base: PartBase): FileDocumentPart[] {
    if (raw.length === 1) return [{ path: base.path, title: base.title, body: raw[0]!.body }]
    const used = new Set<string>()
    return raw.map(part => {
        let path = `${base.path}#${part.suffix}`
        let suffix = 2
        while (used.has(path)) path = `${base.path}#${part.suffix}-${suffix++}`
        used.add(path)
        return {
            path,
            title: `${base.title}${part.label.startsWith('(') ? '' : ','} ${part.label}`,
            body: part.body,
        }
    })
}

const pad = (value: number, width: number) => String(value).padStart(width, '0')

/** Paragraphs and headings are the blocks; a heading starts a new block. */
function textBlocks(text: string): string[] {
    const blocks: string[] = []
    let current: string[] = []
    const flush = () => {
        const block = current.join('\n').trim()
        if (block !== '') blocks.push(block)
        current = []
    }
    for (const line of text.split('\n')) {
        if (/^\s*$/.test(line)) flush()
        else if (/^#{1,6}\s/.test(line) && current.length > 0) {
            flush()
            current = [line]
        } else current.push(line)
    }
    flush()
    return blocks
}

function splitTextParts(text: string, limits: ProjectSourceLimits, base: PartBase): FileReadResult {
    const budget = new PartBudget(limits)
    const perDoc = limits.maxCharsPerDocument
    let current = ''
    const flush = (): boolean => {
        if (current === '') return true
        const kept = budget.add(
            current,
            `(${budget.parts.length + 1})`,
            `part-${pad(budget.parts.length + 1, 4)}`
        )
        current = ''
        return kept
    }
    let stopped = false
    for (const block of textBlocks(text)) {
        if (stopped) break
        if (block.length > perDoc) {
            flush()
            for (const chunk of hardSplit(block, perDoc)) {
                if (
                    !budget.add(
                        chunk,
                        `(${budget.parts.length + 1})`,
                        `part-${pad(budget.parts.length + 1, 4)}`
                    )
                ) {
                    stopped = true
                    break
                }
            }
            continue
        }
        if (current === '') current = block
        else if (current.length + 2 + block.length <= perDoc) current += `\n\n${block}`
        else {
            if (!flush()) {
                stopped = true
                break
            }
            current = block
        }
    }
    if (!stopped) flush()
    if (budget.parts.length === 0 && current !== '') {
        budget.add(current.slice(0, perDoc), '(1)', 'part-0001')
    }
    return {
        documents: namedParts(budget.parts, base),
        partial: budget.partial || stopped,
    }
}

/** Rows under one header: every part starts with the header row again. */
function addRowParts(
    budget: PartBudget,
    limits: ProjectSourceLimits,
    header: string | null,
    rows: readonly string[],
    labelOf: (firstRow: number, lastRow: number) => string,
    suffixOf: (firstRow: number, lastRow: number) => string
): boolean {
    const perDoc = limits.maxCharsPerDocument
    const prefix = header === null || header === '' ? '' : `${header}\n`
    let body = prefix
    let firstRow = 0
    let stopped = false
    const flush = (lastRow: number) => {
        if (body === prefix) return true
        const kept = budget.add(body, labelOf(firstRow, lastRow), suffixOf(firstRow, lastRow))
        body = prefix
        firstRow = 0
        return kept
    }
    for (const [index, row] of rows.entries()) {
        const rowNumber = index + 1
        if (firstRow === 0) firstRow = rowNumber
        const piece = body === prefix ? body + row : `${body}\n${row}`
        if (piece.length <= perDoc) {
            body = piece
            continue
        }
        if (!flush(Math.max(firstRow, rowNumber - 1))) {
            stopped = true
            break
        }
        firstRow = rowNumber
        if (prefix.length + row.length <= perDoc) {
            body = prefix + row
            continue
        }
        for (const chunk of hardSplit(row, perDoc - prefix.length)) {
            if (
                !budget.add(
                    prefix + chunk,
                    labelOf(rowNumber, rowNumber),
                    suffixOf(rowNumber, rowNumber)
                )
            ) {
                stopped = true
                break
            }
        }
        body = prefix
        firstRow = 0
        if (stopped) break
    }
    if (!stopped) flush(rows.length)
    return !stopped
}

function splitRowText(text: string, limits: ProjectSourceLimits, base: PartBase): FileReadResult {
    const lines = text.split('\n')
    const budget = new PartBudget(limits)
    const label = (first: number, last: number) =>
        first === last ? `row ${first}` : `rows ${first}-${last}`
    const suffix = (first: number, last: number) =>
        first === last ? `rows-${pad(first, 6)}` : `rows-${pad(first, 6)}-${pad(last, 6)}`
    const done = addRowParts(budget, limits, lines[0] ?? null, lines.slice(1), label, suffix)
    return { documents: namedParts(budget.parts, base), partial: budget.partial || !done }
}

/** Sheets of a spreadsheet, each cut by rows with its header repeated. */
export function splitSheetDocuments(
    sheets: readonly { readonly title: string; readonly rows: readonly string[] }[],
    limits: ProjectSourceLimits,
    base: PartBase
): FileReadResult {
    const budget = new PartBudget(limits)
    let stopped = false
    const named = sheets.filter(sheet => sheet.rows.length > 0)
    for (const [sheetIndex, sheet] of named.entries()) {
        if (stopped) break
        const label = (first: number, last: number) => {
            const range = first === last ? `row ${first}` : `rows ${first}-${last}`
            return named.length === 1 ? range : `${sheet.title}, ${range}`
        }
        const suffix = (first: number, last: number) => {
            const range =
                first === last ? `rows-${pad(first, 6)}` : `rows-${pad(first, 6)}-${pad(last, 6)}`
            return named.length === 1 ? range : `sheet-${pad(sheetIndex + 1, 4)}-${range}`
        }
        if (sheet.rows.length === 1) {
            stopped = !budget.add(
                sheet.rows[0]!,
                named.length === 1 ? '' : sheet.title,
                named.length === 1 ? 'rows-000001' : `sheet-${pad(sheetIndex + 1, 4)}`
            )
            continue
        }
        stopped = !addRowParts(
            budget,
            limits,
            sheet.rows[0] ?? null,
            sheet.rows.slice(1),
            label,
            suffix
        )
    }
    if (budget.parts.length === 0)
        throw new FileSourceError('empty', 'There is no text to read in this file.')
    return { documents: namedParts(budget.parts, base), partial: budget.partial || stopped }
}

function splitPdfPages(
    pages: readonly string[],
    limits: ProjectSourceLimits,
    base: PartBase
): FileReadResult {
    if (pages.every(page => page.trim() === ''))
        throw new FileSourceError(
            'no_text',
            'This PDF has no text to read. It may be a scan or images only.'
        )
    const budget = new PartBudget(limits)
    const perDoc = limits.maxCharsPerDocument
    let body = ''
    let start = 1
    let stopped = false
    const flush = (end: number) => {
        const label = start === end ? `p. ${start}` : `p. ${start}-${end}`
        const suffix =
            start === end ? `pages-${pad(start, 4)}` : `pages-${pad(start, 4)}-${pad(end, 4)}`
        const kept = budget.add(body, label, suffix)
        body = ''
        start = end + 1
        return kept
    }
    for (const [index, page] of pages.entries()) {
        const pageNumber = index + 1
        const raw = page.trim()
        if (raw === '') continue
        const text = `<!-- page ${pageNumber} -->\n${raw}`
        if (text.length > perDoc) {
            if (body !== '' && !flush(pageNumber - 1)) {
                stopped = true
                break
            }
            start = pageNumber
            for (const chunk of hardSplit(text, perDoc)) {
                if (!budget.add(chunk, `p. ${pageNumber}`, `pages-${pad(pageNumber, 4)}`)) {
                    stopped = true
                    break
                }
            }
            start = pageNumber + 1
            if (stopped) break
            continue
        }
        if (body === '') {
            body = text
        } else if (body.length + 1 + text.length <= perDoc) {
            body += `\n${text}`
        } else if (!flush(pageNumber - 1)) {
            stopped = true
            break
        } else {
            body = text
        }
    }
    if (!stopped && body.trim() !== '') flush(pages.length)
    return { documents: namedParts(budget.parts, base), partial: budget.partial || stopped }
}

function decodeText(bytes: Uint8Array): string {
    if (bytes.includes(0)) throw new FileSourceError('unsupported', 'This file does not hold text.')
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

/** Splits already-read text by its file name: rows for a spreadsheet, blocks otherwise. */
export function splitFileTextDocuments(
    text: string,
    filename: string,
    limits: ProjectSourceLimits,
    base: PartBase
): FileReadResult {
    if (text.trim() === '')
        throw new FileSourceError('empty', 'There is no text to read in this file.')
    return extOf(filename) === '.csv'
        ? splitRowText(text.trim(), limits, base)
        : splitTextParts(text.trim(), limits, base)
}

/**
 * The reading copies of one file. A PDF without text is refused as a scan;
 * text beyond the per-source limit is left out and said in `partial`.
 */
export async function readFileDocuments(
    filename: string,
    contentType: string,
    bytes: Uint8Array,
    limits: ProjectSourceLimits,
    base: PartBase,
    signal?: AbortSignal
): Promise<FileReadResult> {
    const format = fileFormat(filename, contentType)
    if (format === 'pdf') {
        let pages: string[]
        try {
            pages = await extractPdfPages(bytes, signal)
        } catch (error) {
            if (error instanceof FileSourceError) throw error
            if (error instanceof Error && error.name === 'AbortError') throw error
            throw new FileSourceError('unreadable', 'The PDF file could not be read as text.')
        }
        return splitPdfPages(pages, limits, base)
    }
    const text = decodeText(bytes).trim()
    if (text === '') throw new FileSourceError('empty', 'There is no text to read in this file.')
    const result =
        format === 'csv' ? splitRowText(text, limits, base) : splitTextParts(text, limits, base)
    if (result.documents.length === 0)
        throw new FileSourceError('empty', 'There is no text to read in this file.')
    return result
}

async function readStreamBounded(
    stream: ReadableStream<Uint8Array>,
    maxBytes: number
): Promise<Uint8Array> {
    const reader = stream.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            if (value === undefined) continue
            total += value.byteLength
            if (total > maxBytes) {
                throw new FileSourceError(
                    'too_large',
                    'The file exceeds the maximum readable size for a source.'
                )
            }
            chunks.push(value)
        }
    } finally {
        reader.releaseLock()
    }
    const out = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        out.set(chunk, offset)
        offset += chunk.byteLength
    }
    return out
}

export async function readFileSource(options: {
    readonly projectId: string
    readonly sourceId: string
    readonly mediaAssetId: string
    readonly subjectId: string
    readonly mediaAssets: Pick<MediaAssetStore, 'getAsset'>
    readonly mediaStore: MediaStore
    readonly limits: ProjectSourceLimits
    readonly newId: () => string
    readonly signal?: AbortSignal
}): Promise<{ readonly documents: UpsertSourceDocumentInput[]; readonly partial: boolean }> {
    const ref = await options.mediaAssets.getAsset(
        options.projectId,
        options.mediaAssetId,
        options.subjectId
    )
    if (ref === null || ref.asset.deletedAt !== null) {
        throw new FileSourceError('not_found', 'The media library file no longer exists.')
    }
    const { asset, representations: reps } = ref
    const original = reps.find(rep => rep.kind === 'original' && rep.state !== 'deleted')
    if (original === undefined) {
        throw new FileSourceError('not_found', 'The file content is not available in storage.')
    }
    if (original.byteSize !== null && original.byteSize > options.limits.maxFileBytes) {
        throw new FileSourceError(
            'too_large',
            'The file exceeds the maximum readable size for a source.'
        )
    }

    const mime = original.detectedContentType ?? original.declaredContentType ?? ''
    fileFormat(asset.originalFilename, mime)

    const opened = await options.mediaStore.open(original.objectKey)
    if (opened === null) {
        throw new FileSourceError('not_found', 'The file content could not be opened from storage.')
    }
    const bytes = await readStreamBounded(opened.stream, options.limits.maxFileBytes)

    const read = await readFileDocuments(
        asset.originalFilename,
        mime,
        bytes,
        options.limits,
        {
            path: asset.originalFilename || 'file.txt',
            title: asset.originalFilename || 'Uploaded file',
        },
        options.signal
    )
    return {
        partial: read.partial,
        documents: read.documents.map((part, index) => ({
            id: options.newId(),
            path: part.path,
            address:
                read.documents.length === 1 || index === 0
                    ? `media://${asset.id}`
                    : `media://${asset.id}#${index + 1}`,
            title: part.title,
            body: part.body,
        })),
    }
}
