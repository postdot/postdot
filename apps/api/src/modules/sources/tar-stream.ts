import { createGunzip } from 'node:zlib'

import type { ProjectSourceLimits } from '@postdot/core'

/**
 * Streaming reader for `.tar.gz` repository archives.
 *
 * Security invariants:
 * - Reads compressed bytes as a stream through gunzip and a 512-byte USTAR/PAX parser.
 * - Rejects or skips any path that escapes root (`..`, leading `/`, backslashes, NUL).
 * - Never follows symlinks or hardlinks (skips type flags `'1'`, `'2'`, etc.).
 * - Never executes anything and never writes to disk.
 * - Enforces hard limits on total extracted bytes, entry count, and per-entry bytes.
 * - Skips binary files and common generated/vendored directories.
 */

export class ArchiveSecurityError extends Error {
    constructor(
        readonly code: 'bad_path' | 'too_large' | 'too_many_entries' | 'invalid_archive',
        message: string
    ) {
        super(message)
        this.name = 'ArchiveSecurityError'
    }
}

export interface ArchiveTextFile {
    readonly path: string
    readonly text: string
    readonly priority: number
}

const skippedDirs = new Set([
    '.git',
    'node_modules',
    'vendor',
    'dist',
    'build',
    'out',
    '.next',
    '.nuxt',
    '.turbo',
    '.cache',
    'target',
    '__pycache__',
    '.venv',
    'venv',
    'coverage',
])

const binaryExtensions = new Set([
    '.png',
    '.jpg',
    '.jpeg',
    '.gif',
    '.webp',
    '.ico',
    '.bmp',
    '.tiff',
    '.avif',
    '.mp4',
    '.webm',
    '.mov',
    '.avi',
    '.mp3',
    '.wav',
    '.ogg',
    '.flac',
    '.woff',
    '.woff2',
    '.ttf',
    '.otf',
    '.eot',
    '.zip',
    '.gz',
    '.tar',
    '.tgz',
    '.bz2',
    '.xz',
    '.7z',
    '.rar',
    '.pdf',
    '.exe',
    '.dll',
    '.so',
    '.dylib',
    '.wasm',
    '.bin',
    '.class',
    '.jar',
    '.pyc',
    '.o',
    '.a',
    '.sqlite',
    '.db',
    '.lock',
    '.lockb',
])

const lockFileNames = new Set([
    'package-lock.json',
    'yarn.lock',
    'pnpm-lock.yaml',
    'bun.lock',
    'bun.lockb',
    'cargo.lock',
    'poetry.lock',
    'composer.lock',
    'gemfile.lock',
    'go.sum',
])

const docExtensions = new Set(['.md', '.mdx', '.txt', '.rst', '.adoc', '.org'])
const textDecoder = new TextDecoder('utf-8', { fatal: false })

function readNullTerminated(block: Uint8Array, start: number, length: number): string {
    let end = start
    const max = start + length
    while (end < max && block[end] !== 0) end += 1
    return textDecoder.decode(block.subarray(start, end))
}

function parseOctal(block: Uint8Array, start: number, length: number): number {
    // GNU base-256 extension (high bit set)
    if ((block[start] ?? 0) & 0x80) {
        let value = 0
        for (let i = start + 1; i < start + length; i += 1) {
            value = value * 256 + (block[i] ?? 0)
        }
        return value
    }
    const raw = readNullTerminated(block, start, length).trim()
    if (raw === '') return 0
    const parsed = Number.parseInt(raw, 8)
    if (!Number.isFinite(parsed) || parsed < 0) {
        throw new ArchiveSecurityError(
            'invalid_archive',
            'Archive header contains an invalid size.'
        )
    }
    return parsed
}

function isZeroBlock(block: Uint8Array): boolean {
    for (let i = 0; i < block.length; i += 1) {
        if (block[i] !== 0) return false
    }
    return true
}

/**
 * Validates and normalizes an archive entry path, stripping the single top-level
 * repository folder GitHub/GitLab tarballs wrap files in. Throws on traversal.
 */
export function sanitizeArchivePath(rawPath: string): string | null {
    if (rawPath.includes('\0') || rawPath.includes('\\')) {
        throw new ArchiveSecurityError('bad_path', 'Archive contains an unsafe file path.')
    }
    if (rawPath.startsWith('/')) {
        throw new ArchiveSecurityError('bad_path', 'Archive contains an absolute file path.')
    }
    const parts = rawPath.split('/').filter(part => part !== '' && part !== '.')
    for (const part of parts) {
        if (part === '..') {
            throw new ArchiveSecurityError('bad_path', 'Archive contains a path escaping its root.')
        }
    }
    if (parts.length <= 1) return null
    // Strip the top-level wrapper directory (e.g. `owner-repo-sha/...`)
    const relParts = parts.slice(1)
    for (const dir of relParts.slice(0, -1)) {
        if (skippedDirs.has(dir)) return null
    }
    return relParts.join('/')
}

function isLikelyBinaryPath(path: string): boolean {
    const lower = path.toLowerCase()
    const base = lower.split('/').at(-1) ?? ''
    if (lockFileNames.has(base)) return true
    if (lower.endsWith('.min.js') || lower.endsWith('.min.css') || lower.endsWith('.map'))
        return true
    const dot = base.lastIndexOf('.')
    if (dot !== -1 && binaryExtensions.has(base.slice(dot))) return true
    return false
}

function isLikelyBinaryContent(bytes: Uint8Array): boolean {
    const sample = Math.min(bytes.byteLength, 8192)
    let suspicious = 0
    for (let i = 0; i < sample; i += 1) {
        const b = bytes[i]!
        if (b === 0) return true
        if (b < 7 || (b > 13 && b < 32 && b !== 27)) suspicious += 1
    }
    return sample > 0 && suspicious / sample > 0.1
}

/** Lower number = higher priority: documentation and text files first, then code. */
export function archiveFilePriority(path: string): number {
    const lower = path.toLowerCase()
    const base = lower.split('/').at(-1) ?? ''
    if (/^readme(\.[a-z0-9]+)?$/.test(base)) return 0
    if (
        lower.startsWith('docs/') ||
        lower.startsWith('doc/') ||
        lower.startsWith('documentation/') ||
        base.startsWith('changelog') ||
        base.startsWith('contributing') ||
        base.startsWith('license')
    )
        return 1
    const dot = base.lastIndexOf('.')
    if (dot !== -1 && docExtensions.has(base.slice(dot))) return 2
    if (
        base === 'package.json' ||
        base === 'cargo.toml' ||
        base === 'pyproject.toml' ||
        base === 'go.mod'
    )
        return 3
    return 4
}

function parsePaxHeaders(content: Uint8Array): Record<string, string> {
    const text = textDecoder.decode(content)
    const out: Record<string, string> = {}
    let offset = 0
    while (offset < text.length) {
        const space = text.indexOf(' ', offset)
        if (space === -1) break
        const len = Number.parseInt(text.slice(offset, space), 10)
        if (!Number.isFinite(len) || len <= 0) break
        const record = text.slice(space + 1, offset + len)
        const eq = record.indexOf('=')
        if (eq !== -1) {
            out[record.slice(0, eq)] = record.slice(eq + 1).replace(/\n$/, '')
        }
        offset += len
    }
    return out
}

export interface ArchiveReadResult {
    readonly files: ArchiveTextFile[]
    readonly partial: boolean
    readonly partialReason: string | null
}

/**
 * Streams a `.tar.gz` buffer through `createGunzip()` and extracts readable text files
 * prioritized by documentation first, then code.
 *
 * Exceeding entry, extracted-byte, document, or character ceilings stops scanning and
 * returns what was already read with `partial: true` and a plain `partialReason`.
 * Only an unsafe path (`bad_path`) or a corrupt archive (`invalid_archive`) refuses
 * everything.
 */
export async function readTarGzArchive(
    compressed: Uint8Array,
    limits: Pick<
        ProjectSourceLimits,
        | 'maxArchiveExtractedBytes'
        | 'maxArchiveEntries'
        | 'maxArchiveEntryBytes'
        | 'maxDocumentsPerSource'
        | 'maxCharsPerDocument'
        | 'maxCharsPerSource'
    >,
    options: {
        readonly alreadyDecompressed?: boolean
        readonly truncatedInput?: boolean
    } = {}
): Promise<ArchiveReadResult> {
    const files: ArchiveTextFile[] = []
    let totalExtractedBytes = 0
    let entryCount = 0
    let partial = false
    let partialReason: string | null = null

    // State machine over 512-byte tar blocks
    let pending: Uint8Array = new Uint8Array(0)
    let state: 'header' | 'data' = 'header'
    let currentName = ''
    let currentType = '0'
    let currentSize = 0
    let currentPadded = 0
    let currentRead = 0
    let currentSkip = false
    let currentChunks: Uint8Array[] = []
    let nextPaxPath: string | null = null
    let nextGnuLongName: string | null = null
    let done = false

    function appendPending(chunk: Uint8Array) {
        if (pending.byteLength === 0) {
            pending = chunk
            return
        }
        const merged = new Uint8Array(pending.byteLength + chunk.byteLength)
        merged.set(pending, 0)
        merged.set(chunk, pending.byteLength)
        pending = merged
    }

    function processBuffer() {
        while (!done) {
            if (state === 'header') {
                if (pending.byteLength < 512) return
                const block = pending.subarray(0, 512)
                pending = pending.subarray(512)

                if (isZeroBlock(block)) {
                    done = true
                    return
                }

                entryCount += 1
                if (entryCount > limits.maxArchiveEntries) {
                    partial = true
                    partialReason = `Partly read: archive exceeded ${limits.maxArchiveEntries} entries.`
                    done = true
                    return
                }

                const name = readNullTerminated(block, 0, 100)
                const prefix = readNullTerminated(block, 345, 155)
                const fullName =
                    nextPaxPath ?? nextGnuLongName ?? (prefix !== '' ? `${prefix}/${name}` : name)
                nextPaxPath = null
                nextGnuLongName = null

                const typeFlag = String.fromCharCode(block[156] ?? 0)
                const size = parseOctal(block, 124, 12)
                const padded = Math.ceil(size / 512) * 512

                totalExtractedBytes += size
                if (totalExtractedBytes > limits.maxArchiveExtractedBytes) {
                    partial = true
                    partialReason = 'Partly read: archive exceeded the uncompressed size limit.'
                    done = true
                    return
                }

                currentName = fullName
                currentType = typeFlag
                currentSize = size
                currentPadded = padded
                currentRead = 0
                currentChunks = []

                const isMetadata = typeFlag === 'x' || typeFlag === 'L'
                const isRegularFile = typeFlag === '0' || typeFlag === '\0'
                if (isMetadata) {
                    currentSkip = size > 64 * 1024
                } else if (isRegularFile) {
                    // Validate path for EVERY regular file (never silently ignore traversal!)
                    const safePath = sanitizeArchivePath(fullName)
                    if (
                        safePath === null ||
                        size === 0 ||
                        size > limits.maxArchiveEntryBytes ||
                        isLikelyBinaryPath(safePath)
                    ) {
                        currentSkip = true
                    } else {
                        currentName = safePath
                        currentSkip = false
                    }
                } else {
                    // Directories ('5'), symlinks ('2'), hardlinks ('1'), global pax ('g'):
                    // never follow links, never extract non-regular entries.
                    currentSkip = true
                }

                if (padded > 0) {
                    state = 'data'
                }
            } else {
                if (pending.byteLength === 0) return
                const remaining = currentPadded - currentRead
                const take = Math.min(remaining, pending.byteLength)
                const slice = pending.subarray(0, take)
                pending = pending.subarray(take)

                if (!currentSkip && currentRead < currentSize) {
                    const dataTake = Math.min(take, currentSize - currentRead)
                    currentChunks.push(slice.slice(0, dataTake))
                }
                currentRead += take

                if (currentRead >= currentPadded) {
                    if (!currentSkip) {
                        const content = concatChunks(currentChunks, currentSize)
                        if (currentType === 'x') {
                            const pax = parsePaxHeaders(content)
                            if (pax.path !== undefined) nextPaxPath = pax.path
                        } else if (currentType === 'L') {
                            nextGnuLongName = textDecoder.decode(content).replace(/\0+$/, '')
                        } else if (!isLikelyBinaryContent(content)) {
                            const text = textDecoder
                                .decode(content)
                                .slice(0, limits.maxCharsPerDocument)
                            files.push({
                                path: currentName,
                                text,
                                priority: archiveFilePriority(currentName),
                            })
                        }
                    }
                    state = 'header'
                    currentChunks = []
                }
            }
        }
    }

    if (options.alreadyDecompressed) {
        appendPending(compressed)
        processBuffer()
    } else {
        await new Promise<void>((resolve, reject) => {
            const gunzip = createGunzip()
            let settled = false
            const fail = (error: unknown) => {
                if (settled) return
                settled = true
                gunzip.destroy()
                reject(error)
            }
            gunzip.on('data', (chunk: Buffer) => {
                try {
                    if (done) return
                    appendPending(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength))
                    processBuffer()
                } catch (error) {
                    fail(error)
                }
            })
            gunzip.on('error', error => {
                if (error instanceof ArchiveSecurityError) {
                    fail(error)
                    return
                }
                if (options.truncatedInput && files.length > 0) {
                    partial = true
                    partialReason = 'Partly read: archive exceeded the download size limit.'
                    if (!settled) {
                        settled = true
                        resolve()
                    }
                    return
                }
                fail(
                    new ArchiveSecurityError(
                        'invalid_archive',
                        'The repository archive could not be decompressed.'
                    )
                )
            })
            gunzip.on('end', () => {
                if (!settled) {
                    settled = true
                    resolve()
                }
            })
            gunzip.end(compressed)
        })
    }

    if (options.truncatedInput && !partial) {
        partial = true
        partialReason = 'Partly read: archive exceeded the download size limit.'
    }

    // Prioritize documentation and text files first, then code, and apply document/char caps.
    files.sort((a, b) => a.priority - b.priority || (a.path < b.path ? -1 : 1))
    const selected: ArchiveTextFile[] = []
    let totalChars = 0
    for (const file of files) {
        if (selected.length >= limits.maxDocumentsPerSource) {
            partial = true
            partialReason ??= `Partly read: kept ${limits.maxDocumentsPerSource} documents (documentation first).`
            break
        }
        if (totalChars + file.text.length > limits.maxCharsPerSource) {
            partial = true
            partialReason ??= 'Partly read: reached the character limit for this source.'
            const remaining = limits.maxCharsPerSource - totalChars
            if (remaining < 200) break
            selected.push({ ...file, text: file.text.slice(0, remaining) })
            break
        }
        selected.push(file)
        totalChars += file.text.length
    }
    return { files: selected, partial, partialReason }
}

function concatChunks(chunks: readonly Uint8Array[], totalLength: number): Uint8Array {
    if (chunks.length === 1 && chunks[0]!.byteLength === totalLength) return chunks[0]!
    const out = new Uint8Array(totalLength)
    let offset = 0
    for (const chunk of chunks) {
        out.set(chunk, offset)
        offset += chunk.byteLength
    }
    return out
}
