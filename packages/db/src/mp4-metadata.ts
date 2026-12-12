// cspell:words isom trak ftyp moov mdat stsz mdia minf stbl edts dinf udta stco co64 ilst ISO6709
/**
 * Remove location metadata from MP4 videos by dropping `udta` boxes
 * (which carry ©xyz and QuickTime location keys) anywhere inside
 * `moov`, and top-level `meta` boxes. The movie box is buffered under
 * a size limit the inspector already enforces; media data streams
 * through untouched. Removing bytes shifts sample offsets, so `stco`
 * and `co64` entries are adjusted by the bytes removed before the
 * samples they point at. A parse failure throws: callers fail the
 * upload visibly instead of storing unstripped location data.
 */

export interface Mp4BoxRange {
    readonly start: number
    readonly end: number
}

export interface Mp4MetadataAnalysis {
    readonly changed: boolean
    /** Size of the cleaned file in bytes. */
    readonly finalSize: number
    readonly cleanedMoov: Uint8Array | null
    readonly moovRange: Mp4BoxRange | null
    readonly metaRanges: readonly Mp4BoxRange[]
}

const maxBoxes = 8192
const maxDepth = 12

let stripLock: Promise<void> = Promise.resolve()

/** Serialize video metadata rewrites so concurrent finalizes stay bounded. */
export function withMp4StripLock<T>(run: () => Promise<T>): Promise<T> {
    const result = stripLock.then(run, run)
    stripLock = result.then(
        () => undefined,
        () => undefined
    )
    return result
}

export async function analyzeMp4Metadata(
    source: ReadableStream<Uint8Array>,
    fileSize: number,
    moovLimitBytes: number
): Promise<Mp4MetadataAnalysis> {
    const reader = new StreamBoxReader(source)
    try {
        return await analyzeWithReader(reader, fileSize, moovLimitBytes)
    } finally {
        reader.release()
    }
}

async function analyzeWithReader(
    reader: StreamBoxReader,
    fileSize: number,
    moovLimitBytes: number
): Promise<Mp4MetadataAnalysis> {
    const metaRanges: Mp4BoxRange[] = []
    let cleanedMoov: Uint8Array | null = null
    let moovRange: Mp4BoxRange | null = null
    let removedBytes = 0
    let boxes = 0
    for (;;) {
        const header = await reader.readBoxHeader(fileSize)
        if (header === null) break
        boxes += 1
        if (boxes > maxBoxes) throw new Error('Invalid MP4 box count')
        if (header.type === 'moov') {
            if (header.size > moovLimitBytes) {
                throw new Error('MP4 movie metadata too large to strip')
            }
            if (moovRange !== null) throw new Error('Repeated MP4 movie box')
            const bytes = await reader.takeExact(header.size)
            const cleaned = cleanMoov(bytes, header.start)
            cleanedMoov = cleaned.bytes
            moovRange = { start: header.start, end: header.start + header.size }
            removedBytes += cleaned.removedBytes
        } else if (header.type === 'meta') {
            metaRanges.push({ start: header.start, end: header.start + header.size })
            removedBytes += header.size
            await reader.skipExact(header.size)
        } else {
            await reader.skipExact(header.size)
        }
    }
    if (reader.position !== fileSize) throw new Error('Truncated MP4 file')
    const changed = metaRanges.length > 0 || (cleanedMoov !== null && removedBytes > 0)
    return {
        changed,
        finalSize: fileSize - removedBytes,
        cleanedMoov: changed ? cleanedMoov : null,
        moovRange,
        metaRanges,
    }
}

/** Stream the cleaned file: cleaned moov in place, meta boxes dropped. */
export function mp4MetadataStream(
    source: ReadableStream<Uint8Array>,
    analysis: Mp4MetadataAnalysis
): ReadableStream<Uint8Array> {
    const iterator = cleanedChunks(source, analysis)
    return new ReadableStream<Uint8Array>({
        async pull(controller) {
            const next = await iterator.next()
            if (next.done) {
                controller.close()
            } else {
                controller.enqueue(next.value)
            }
        },
    })
}

async function* cleanedChunks(
    source: ReadableStream<Uint8Array>,
    analysis: Mp4MetadataAnalysis
): AsyncGenerator<Uint8Array> {
    const reader = new StreamBoxReader(source)
    try {
        yield* cleanedChunksWithReader(reader, analysis)
    } finally {
        reader.release()
    }
}

async function* cleanedChunksWithReader(
    reader: StreamBoxReader,
    analysis: Mp4MetadataAnalysis
): AsyncGenerator<Uint8Array> {
    const fileSize = analysis.finalSize + removedTotal(analysis)
    for (;;) {
        const header = await reader.readBoxHeader(fileSize)
        if (header === null) break
        const range: Mp4BoxRange = { start: header.start, end: header.start + header.size }
        if (analysis.moovRange !== null && range.start === analysis.moovRange.start) {
            await reader.skipExact(header.size)
            if (analysis.cleanedMoov !== null && analysis.cleanedMoov.byteLength > 0) {
                yield analysis.cleanedMoov
            }
        } else if (analysis.metaRanges.some(meta => meta.start === range.start)) {
            await reader.skipExact(header.size)
        } else {
            let remaining = header.size
            while (remaining > 0) {
                const chunk = await reader.takeUpTo(remaining)
                yield chunk
                remaining -= chunk.byteLength
            }
        }
    }
    if (reader.position !== fileSize) throw new Error('Truncated MP4 file')
}

function removedTotal(analysis: Mp4MetadataAnalysis): number {
    const meta = analysis.metaRanges.reduce((sum, range) => sum + (range.end - range.start), 0)
    if (analysis.moovRange === null || analysis.cleanedMoov === null) return meta
    return (
        meta + (analysis.moovRange.end - analysis.moovRange.start - analysis.cleanedMoov.byteLength)
    )
}

interface BoxHeader {
    readonly type: string
    readonly start: number
    /** Total box size including the header. */
    readonly size: number
    readonly headerSize: number
}

interface ChunkReader {
    read(): Promise<{ readonly done: boolean; readonly value?: Uint8Array }>
    releaseLock(): void
}

class StreamBoxReader {
    private readonly reader: ChunkReader
    private buffer = new Uint8Array(0)
    private eof = false
    private offset = 0

    constructor(source: ReadableStream<Uint8Array>) {
        this.reader = source.getReader()
    }

    release(): void {
        try {
            this.reader.releaseLock()
        } catch {
            // The stream is already spent.
        }
    }

    get position(): number {
        return this.offset
    }

    private async fillUntil(minimum: number): Promise<void> {
        while (this.buffer.byteLength < minimum && !this.eof) {
            const result = await this.reader.read()
            if (result.done || result.value === undefined) {
                this.eof = true
                break
            }
            const merged = new Uint8Array(this.buffer.byteLength + result.value.byteLength)
            merged.set(this.buffer)
            merged.set(result.value, this.buffer.byteLength)
            this.buffer = merged
        }
    }

    async readBoxHeader(fileSize: number): Promise<BoxHeader | null> {
        await this.fillUntil(8)
        if (this.buffer.byteLength === 0) return null
        if (this.buffer.byteLength < 8) throw new Error('Truncated MP4 box header')
        const view = new DataView(
            this.buffer.buffer,
            this.buffer.byteOffset,
            this.buffer.byteLength
        )
        const size32 = view.getUint32(0)
        let headerSize = 8
        let size: number
        if (size32 === 1) {
            await this.fillUntil(16)
            if (this.buffer.byteLength < 16) throw new Error('Truncated MP4 box header')
            headerSize = 16
            const large = view.getBigUint64(8)
            if (large > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Invalid MP4 box size')
            size = Number(large)
        } else if (size32 === 0) {
            size = fileSize - this.offset
        } else {
            size = size32
        }
        const type = String.fromCharCode(
            this.buffer[4]!,
            this.buffer[5]!,
            this.buffer[6]!,
            this.buffer[7]!
        )
        if (size < headerSize || size > fileSize - this.offset) {
            throw new Error('Invalid MP4 box size')
        }
        return { type, start: this.offset, size, headerSize }
    }

    async takeExact(count: number): Promise<Uint8Array> {
        await this.fillUntil(count)
        if (this.buffer.byteLength < count) throw new Error('Truncated MP4 file')
        const taken = this.buffer.slice(0, count)
        this.buffer = this.buffer.subarray(count)
        this.offset += count
        return taken
    }

    async skipExact(count: number): Promise<void> {
        let remaining = count
        while (remaining > 0) {
            const chunk = await this.takeUpTo(remaining)
            remaining -= chunk.byteLength
        }
    }

    async takeUpTo(count: number): Promise<Uint8Array> {
        if (this.buffer.byteLength === 0) {
            await this.fillUntil(1)
            if (this.buffer.byteLength === 0) throw new Error('Truncated MP4 file')
        }
        const taken = this.buffer.slice(0, Math.min(count, this.buffer.byteLength))
        this.buffer = this.buffer.subarray(taken.byteLength)
        this.offset += taken.byteLength
        return taken
    }
}

const containerTypes: ReadonlySet<string> = new Set([
    'moov',
    'trak',
    'mdia',
    'minf',
    'stbl',
    'edts',
    'dinf',
])

interface MoovBox {
    readonly type: string
    readonly start: number
    readonly size: number
    readonly headerSize: number
}

function parseMoovBoxes(bytes: Uint8Array, start: number, end: number): MoovBox[] {
    const boxes: MoovBox[] = []
    let offset = start
    while (offset < end) {
        if (end - offset < 8) throw new Error('Invalid MP4 metadata box')
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        const size32 = view.getUint32(offset)
        let headerSize = 8
        let size: number
        if (size32 === 1) {
            if (end - offset < 16) throw new Error('Invalid MP4 metadata box')
            headerSize = 16
            const large = view.getBigUint64(offset + 8)
            if (large > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Invalid MP4 box size')
            size = Number(large)
        } else if (size32 === 0) {
            size = end - offset
        } else {
            size = size32
        }
        if (size < headerSize || size > end - offset) {
            throw new Error('Invalid MP4 metadata box size')
        }
        boxes.push({
            type: String.fromCharCode(
                bytes[offset + 4]!,
                bytes[offset + 5]!,
                bytes[offset + 6]!,
                bytes[offset + 7]!
            ),
            start: offset,
            size,
            headerSize,
        })
        offset += size
    }
    return boxes
}

function cleanMoov(
    moovBytes: Uint8Array,
    moovStart: number
): { readonly bytes: Uint8Array; readonly removedBytes: number } {
    const rootHeaderSize =
        new DataView(moovBytes.buffer, moovBytes.byteOffset, moovBytes.byteLength).getUint32(0) ===
        1
            ? 16
            : 8
    const removals: Mp4BoxRange[] = []
    collectUdtaRanges(moovBytes, rootHeaderSize, moovBytes.byteLength, 0, removals)
    if (removals.length === 0) return { bytes: moovBytes, removedBytes: 0 }
    const absoluteRemovals = removals.map(range => ({
        start: range.start + moovStart,
        end: range.end + moovStart,
    }))
    const removedBefore = (value: number) =>
        absoluteRemovals.reduce(
            (sum, range) => (range.end <= value ? sum + (range.end - range.start) : sum),
            0
        )
    const body = rebuildContainer(moovBytes, rootHeaderSize, moovBytes.byteLength, 0, removedBefore)
    const rebuilt = concatBytes([boxTypeHeader('moov', body.byteLength + 8), body])
    return {
        bytes: rebuilt,
        removedBytes: moovBytes.byteLength - rebuilt.byteLength,
    }
}

function collectUdtaRanges(
    bytes: Uint8Array,
    start: number,
    end: number,
    depth: number,
    removals: Mp4BoxRange[]
): void {
    if (depth > maxDepth) throw new Error('MP4 metadata nesting too deep')
    for (const box of parseMoovBoxes(bytes, start, end)) {
        if (box.type === 'udta') {
            // An empty or unrelated udta carries nothing to remove;
            // leaving it keeps clean files byte-identical.
            if (udtaHasLocation(bytes, box.start + box.headerSize, box.start + box.size, depth)) {
                removals.push({ start: box.start, end: box.start + box.size })
            }
        } else if (containerTypes.has(box.type)) {
            collectUdtaRanges(
                bytes,
                box.start + box.headerSize,
                box.start + box.size,
                depth + 1,
                removals
            )
        } else if (box.type === 'meta') {
            collectUdtaRanges(
                bytes,
                box.start + box.headerSize + 4,
                box.start + box.size,
                depth + 1,
                removals
            )
        }
    }
}

const locationContainers: ReadonlySet<string> = new Set([...containerTypes, 'meta', 'ilst', 'keys'])

/** True when a udta subtree holds a location entry or an ISO6709 key. */
function udtaHasLocation(bytes: Uint8Array, start: number, end: number, depth: number): boolean {
    if (depth > maxDepth) return false
    for (const box of parseMoovBoxes(bytes, start, end)) {
        if (box.type === '©xyz') return true
        if (locationContainers.has(box.type)) {
            const bodyStart = box.start + box.headerSize + (box.type === 'meta' ? 4 : 0)
            if (udtaHasLocation(bytes, bodyStart, box.start + box.size, depth + 1)) return true
        }
    }
    const text = new TextDecoder('latin1').decode(bytes.subarray(start, end))
    return text.includes('ISO6709')
}

function rebuildContainer(
    bytes: Uint8Array,
    start: number,
    end: number,
    depth: number,
    removedBefore: (value: number) => number
): Uint8Array {
    if (depth > maxDepth) throw new Error('MP4 metadata nesting too deep')
    const parts: Uint8Array[] = []
    for (const box of parseMoovBoxes(bytes, start, end)) {
        if (
            box.type === 'udta' &&
            udtaHasLocation(bytes, box.start + box.headerSize, box.start + box.size, depth)
        ) {
            continue
        }
        if (containerTypes.has(box.type)) {
            const inner = rebuildContainer(
                bytes,
                box.start + box.headerSize,
                box.start + box.size,
                depth + 1,
                removedBefore
            )
            const rebuilt = concatBytes([boxTypeHeader(box.type, inner.byteLength + 8), inner])
            parts.push(rebuilt)
        } else if (box.type === 'meta') {
            const prefix = bytes.subarray(
                box.start + box.headerSize,
                box.start + box.headerSize + 4
            )
            const inner = rebuildContainer(
                bytes,
                box.start + box.headerSize + 4,
                box.start + box.size,
                depth + 1,
                removedBefore
            )
            const rebuilt = concatBytes([
                boxTypeHeader(box.type, inner.byteLength + 12),
                prefix,
                inner,
            ])
            parts.push(rebuilt)
        } else if (box.type === 'stco' || box.type === 'co64') {
            const patched = patchChunkOffsets(
                bytes.subarray(box.start, box.start + box.size),
                box.type === 'co64',
                removedBefore
            )
            parts.push(patched)
        } else {
            const copied = bytes.subarray(box.start, box.start + box.size)
            parts.push(copied)
        }
    }
    return concatBytes(parts)
}

function patchChunkOffsets(
    box: Uint8Array,
    wide: boolean,
    removedBefore: (value: number) => number
): Uint8Array {
    const copy = new Uint8Array(box)
    const view = new DataView(copy.buffer, copy.byteOffset, copy.byteLength)
    const headerSize = view.getUint32(0) === 1 ? 16 : 8
    if (copy.byteLength < headerSize + 8) throw new Error('Invalid MP4 chunk offset box')
    const count = view.getUint32(headerSize + 4)
    const entrySize = wide ? 8 : 4
    if (headerSize + 8 + count * entrySize > copy.byteLength) {
        throw new Error('Invalid MP4 chunk offset box')
    }
    for (let index = 0; index < count; index += 1) {
        const at = headerSize + 8 + index * entrySize
        if (wide) {
            const value = Number(view.getBigUint64(at))
            view.setBigUint64(at, BigInt(value - removedBefore(value)))
        } else {
            const value = view.getUint32(at)
            view.setUint32(at, value - removedBefore(value))
        }
    }
    return copy
}

function boxTypeHeader(type: string, size: number): Uint8Array {
    const header = new Uint8Array(8)
    new DataView(header.buffer).setUint32(0, size)
    header.set(new TextEncoder().encode(type), 4)
    return header
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
    const total = parts.reduce((sum, part) => sum + part.byteLength, 0)
    const out = new Uint8Array(total)
    let offset = 0
    for (const part of parts) {
        out.set(part, offset)
        offset += part.byteLength
    }
    return out
}
