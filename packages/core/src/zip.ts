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

const maxUint16 = 0xffff
const maxUint32 = 0xffffffff

export function createZipWriter(write: (chunk: Uint8Array) => void | Promise<void>): ZipWriter {
    const encoder = new TextEncoder()
    const entries: EntryRecord[] = []
    let offset = 0
    const writer: ZipWriter = {
        begin(name) {
            const encoded = encoder.encode(name)
            // The header fields are fixed-width; refuse instead of wrapping.
            if (encoded.byteLength > maxUint16)
                throw new Error(`The archive entry name is too long: ${name}`)
            if (entries.length >= maxUint16)
                throw new Error('The archive has too many entries for the zip format')
            if (offset > maxUint32 - (30 + encoded.byteLength))
                throw new Error('The archive is too large for the zip format')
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
                        if (record.size > maxUint32 - chunk.byteLength)
                            throw new Error(
                                `The archive entry ${name} is too large for the zip format`
                            )
                        if (offset > maxUint32 - chunk.byteLength)
                            throw new Error('The archive is too large for the zip format')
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
                        if (offset > maxUint32 - 16)
                            throw new Error('The archive is too large for the zip format')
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
            if (entries.length > maxUint16)
                throw new Error('The archive has too many entries for the zip format')
            if (offset > maxUint32) throw new Error('The archive is too large for the zip format')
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
            if (size > maxUint32) throw new Error('The archive is too large for the zip format')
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

export interface ZipReadLimits {
    /** Largest single entry, in bytes. */
    readonly maxEntryBytes?: number
    /** Largest archive as a whole, in bytes; reading stops past it. */
    readonly maxTotalBytes?: number
    /** Largest number of entries. */
    readonly maxEntries?: number
}

/**
 * Reads the stored entries of an archive this writer produced. Each entry is
 * read whole, which bounds one entry in memory, never the archive: the caller
 * decides how large a single document or media file may be.
 *
 * The central directory is treated as hostile input from another installation:
 * every offset and length is checked against the bytes actually read, entry
 * names must be plain relative paths and unique, and the stored checksum of
 * every entry is verified before its bytes are handed back.
 */
export async function readZipEntries(
    source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    options: ZipReadLimits = {}
): Promise<ZipArchiveEntry[]> {
    const maxEntryBytes = options.maxEntryBytes ?? 256 * 1024 * 1024
    const maxTotalBytes = options.maxTotalBytes ?? 512 * 1024 * 1024
    const maxEntries = options.maxEntries ?? 4096
    const chunks: Uint8Array[] = []
    let total = 0
    for await (const chunk of source) {
        total += chunk.byteLength
        if (total > maxTotalBytes)
            throw new Error('The archive is larger than this installation accepts')
        chunks.push(chunk)
    }
    const bytes = new Uint8Array(total)
    let cursor = 0
    for (const chunk of chunks) {
        bytes.set(chunk, cursor)
        cursor += chunk.byteLength
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const decoder = new TextDecoder()
    const damaged = () => new Error('The archive central directory is damaged')
    const need = (offset: number, size: number) => {
        if (offset < 0 || size < 0 || offset + size > bytes.byteLength) throw damaged()
    }
    const u16 = (offset: number) => {
        need(offset, 2)
        return view.getUint16(offset, true)
    }
    const u32 = (offset: number) => {
        need(offset, 4)
        return view.getUint32(offset, true)
    }

    // The end record is last, but a comment could follow it; scan backwards
    // for a signature whose comment length lands exactly on the last byte.
    let end = -1
    for (let index = bytes.byteLength - 22; index >= 0; index -= 1) {
        if (view.getUint32(index, true) !== endOfCentralDirectorySignature) continue
        if (index + 22 + u16(index + 20) === bytes.byteLength) {
            end = index
            break
        }
    }
    if (end < 0) throw new Error('The archive is not a zip file')
    if (u16(end + 4) !== 0 || u16(end + 6) !== 0) throw damaged()
    const count = u16(end + 10)
    if (u16(end + 8) !== count) throw damaged()
    if (count > maxEntries)
        throw new Error('The archive has more entries than this installation accepts')
    const centralSize = u32(end + 12)
    const centralOffset = u32(end + 16)
    need(centralOffset, centralSize)
    if (centralOffset + centralSize > end) throw damaged()

    let pointer = centralOffset
    const entries: ZipArchiveEntry[] = []
    const names = new Set<string>()
    for (let index = 0; index < count; index += 1) {
        need(pointer, 46)
        if (u32(pointer) !== centralHeaderSignature) throw damaged()
        if (u16(pointer + 10) !== 0) throw new Error('The archive entry is compressed')
        const crc = u32(pointer + 16)
        const compressedSize = u32(pointer + 20)
        if (u32(pointer + 24) !== compressedSize) throw new Error('The archive entry is compressed')
        const nameLength = u16(pointer + 28)
        const extraLength = u16(pointer + 30)
        const commentLength = u16(pointer + 32)
        const localOffset = u32(pointer + 42)
        const nameStart = pointer + 46
        need(nameStart, nameLength + extraLength + commentLength)
        const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength))
        if (
            name.startsWith('/') ||
            name.includes('\\') ||
            name.split('/').some(segment => segment === '..')
        )
            throw new Error(`The archive entry ${name} has an unsafe name`)
        if (names.has(name)) throw new Error(`The archive entry ${name} appears twice`)
        names.add(name)
        if (compressedSize > maxEntryBytes)
            throw new Error(`The archive entry ${name} is larger than this installation accepts`)

        need(localOffset, 30)
        if (u32(localOffset) !== localHeaderSignature)
            throw new Error(`The archive entry ${name} has no local header`)
        if (u16(localOffset + 8) !== 0) throw new Error(`The archive entry ${name} is compressed`)
        const localNameLength = u16(localOffset + 26)
        const localExtraLength = u16(localOffset + 28)
        const start = localOffset + 30 + localNameLength + localExtraLength
        need(start, compressedSize)
        if (start + compressedSize > centralOffset) throw damaged()
        const entryBytes = bytes.subarray(start, start + compressedSize)
        if (crc32(entryBytes) !== crc)
            throw new Error(`The archive entry ${name} failed its checksum`)
        entries.push({ name, bytes: entryBytes })
        pointer = nameStart + nameLength + extraLength + commentLength
    }
    if (pointer !== centralOffset + centralSize) throw damaged()
    return entries
}
