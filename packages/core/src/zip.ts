/**
 * A small streaming ZIP codec for project archives.
 *
 * The archive is written while it is read from the database and the media store,
 * so neither the entries nor their sizes are known when writing starts: entries
 * are stored (no compression) and carry a data descriptor, which is why the
 * local header claims zero sizes and the real ones follow the data. A reader
 * only has to accept what this writer produces, so it requires stored entries
 * and reads the central directory to find them.
 *
 * Compression is deliberately absent. The documents are JSON that the transport
 * compresses again, and the media files are already compressed; letting a
 * compressor run here would only trade ratio for the memory and CPU that the
 * streaming contract is protecting.
 */

const localHeaderSignature = 0x04034b50
const dataDescriptorSignature = 0x08074b50
const centralHeaderSignature = 0x02014b50
const endOfCentralDirectorySignature = 0x06054b50
const dataDescriptorFlag = 0x0008
const utf8NameFlag = 0x0800
const zipVersion = 20

const crcTable = (() => {
    const table = new Uint32Array(256)
    for (let index = 0; index < 256; index += 1) {
        let value = index
        for (let bit = 0; bit < 8; bit += 1) {
            value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
        }
        table[index] = value >>> 0
    }
    return table
})()

export function crc32(bytes: Uint8Array, seed = 0): number {
    let value = (seed ^ 0xffffffff) >>> 0
    for (const byte of bytes) value = (crcTable[(value ^ byte) & 0xff]! ^ (value >>> 8)) >>> 0
    return (value ^ 0xffffffff) >>> 0
}

interface EntryRecord {
    readonly name: Uint8Array
    readonly crc: number
    readonly size: number
    readonly offset: number
}

export interface ZipEntryWriter {
    /** Appends bytes to the entry; the size and checksum are tracked as they pass. */
    write(chunk: Uint8Array): Promise<void>
    /** Closes the entry and writes its descriptor. */
    close(): Promise<void>
}

export interface ZipWriter {
    /** Starts a stored entry. Entry names use forward slashes and may be nested. */
    begin(name: string): Promise<ZipEntryWriter>
    /** Writes the central directory. Call once, after every entry is closed. */
    finish(): Promise<void>
}

export function createZipWriter(write: (chunk: Uint8Array) => void | Promise<void>): ZipWriter {
    const encoder = new TextEncoder()
    const entries: EntryRecord[] = []
    let offset = 0
    const writer: ZipWriter = {
        begin(name) {
            const encoded = encoder.encode(name)
            const header = new Uint8Array(30 + encoded.byteLength)
            const view = new DataView(header.buffer)
            view.setUint32(0, localHeaderSignature, true)
            view.setUint16(4, zipVersion, true)
            view.setUint16(6, utf8NameFlag | dataDescriptorFlag, true)
            view.setUint16(8, 0, true)
            view.setUint16(10, 0, true)
            view.setUint16(12, 0x21, true)
            view.setUint32(14, 0, true)
            view.setUint32(18, 0, true)
            view.setUint32(22, 0, true)
            view.setUint16(26, encoded.byteLength, true)
            view.setUint16(28, 0, true)
            header.set(encoded, 30)
            const record: EntryRecord = { name: encoded, crc: 0, size: 0, offset }
            entries.push(record)
            offset += header.byteLength
            return (async () => {
                await write(header)
                let closed = false
                return {
                    async write(chunk) {
                        if (closed) throw new Error('The zip entry is already closed')
                        if (chunk.byteLength === 0) return
                        // `crc32` chains through the seed, so the checksum is never kept whole.
                        Object.assign(record, {
                            crc: crc32(chunk, record.crc),
                            size: record.size + chunk.byteLength,
                        })
                        offset += chunk.byteLength
                        await write(chunk)
                    },
                    async close() {
                        if (closed) throw new Error('The zip entry is already closed')
                        closed = true
                        const descriptor = new Uint8Array(16)
                        const descriptorView = new DataView(descriptor.buffer)
                        descriptorView.setUint32(0, dataDescriptorSignature, true)
                        descriptorView.setUint32(4, record.crc, true)
                        descriptorView.setUint32(8, record.size, true)
                        descriptorView.setUint32(12, record.size, true)
                        offset += descriptor.byteLength
                        await write(descriptor)
                    },
                }
            })()
        },
        async finish() {
            const start = offset
            for (const entry of entries) {
                const header = new Uint8Array(46 + entry.name.byteLength)
                const view = new DataView(header.buffer)
                view.setUint32(0, centralHeaderSignature, true)
                view.setUint16(4, zipVersion, true)
                view.setUint16(6, zipVersion, true)
                view.setUint16(8, utf8NameFlag | dataDescriptorFlag, true)
                view.setUint16(10, 0, true)
                view.setUint16(12, 0, true)
                view.setUint16(14, 0x21, true)
                view.setUint32(16, entry.crc, true)
                view.setUint32(20, entry.size, true)
                view.setUint32(24, entry.size, true)
                view.setUint16(28, entry.name.byteLength, true)
                view.setUint16(30, 0, true)
                view.setUint16(32, 0, true)
                view.setUint16(34, 0, true)
                view.setUint16(36, 0, true)
                view.setUint32(38, 0, true)
                view.setUint32(42, entry.offset, true)
                header.set(entry.name, 46)
                offset += header.byteLength
                await write(header)
            }
            const size = offset - start
            const end = new Uint8Array(22)
            const endView = new DataView(end.buffer)
            endView.setUint32(0, endOfCentralDirectorySignature, true)
            endView.setUint16(4, 0, true)
            endView.setUint16(6, 0, true)
            endView.setUint16(8, entries.length, true)
            endView.setUint16(10, entries.length, true)
            endView.setUint32(12, size, true)
            endView.setUint32(16, start, true)
            endView.setUint16(20, 0, true)
            offset += end.byteLength
            await write(end)
        },
    }
    return writer
}

export interface ZipArchiveEntry {
    readonly name: string
    readonly bytes: Uint8Array
}

/**
 * Reads the stored entries of an archive this writer produced. Each entry is
 * read whole, which bounds one entry in memory, never the archive: the caller
 * decides how large a single document or media file may be.
 */
export async function readZipEntries(
    source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    options: { readonly maxEntryBytes?: number } = {}
): Promise<ZipArchiveEntry[]> {
    const chunks: Uint8Array[] = []
    let total = 0
    for await (const chunk of source) {
        chunks.push(chunk)
        total += chunk.byteLength
    }
    const bytes = new Uint8Array(total)
    let cursor = 0
    for (const chunk of chunks) {
        bytes.set(chunk, cursor)
        cursor += chunk.byteLength
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const maxEntryBytes = options.maxEntryBytes ?? 256 * 1024 * 1024
    const decoder = new TextDecoder()

    // The end record is last, but a comment could follow it; scan backwards.
    let end = -1
    for (let index = bytes.byteLength - 22; index >= 0; index -= 1) {
        if (view.getUint32(index, true) === endOfCentralDirectorySignature) {
            end = index
            break
        }
    }
    if (end < 0) throw new Error('The archive is not a zip file')
    const count = view.getUint16(end + 10, true)
    let pointer = view.getUint32(end + 16, true)
    const entries: ZipArchiveEntry[] = []
    for (let index = 0; index < count; index += 1) {
        if (view.getUint32(pointer, true) !== centralHeaderSignature)
            throw new Error('The archive central directory is damaged')
        const compressedSize = view.getUint32(pointer + 20, true)
        const nameLength = view.getUint16(pointer + 28, true)
        const extraLength = view.getUint16(pointer + 30, true)
        const commentLength = view.getUint16(pointer + 32, true)
        const localOffset = view.getUint32(pointer + 42, true)
        const name = decoder.decode(bytes.subarray(pointer + 46, pointer + 46 + nameLength))
        pointer += 46 + nameLength + extraLength + commentLength
        if (compressedSize > maxEntryBytes)
            throw new Error(`The archive entry ${name} is larger than this installation accepts`)

        if (view.getUint32(localOffset, true) !== localHeaderSignature)
            throw new Error(`The archive entry ${name} has no local header`)
        const localNameLength = view.getUint16(localOffset + 26, true)
        const localExtraLength = view.getUint16(localOffset + 28, true)
        const method = view.getUint16(localOffset + 8, true)
        if (method !== 0) throw new Error(`The archive entry ${name} is compressed`)
        const start = localOffset + 30 + localNameLength + localExtraLength
        entries.push({ name, bytes: bytes.subarray(start, start + compressedSize) })
    }
    return entries
}
