// cspell:ignore acTL tEXt IDAT
import { previewFixturePng } from '../../../packages/db/src/image-preview-fixture'

/**
 * Test fixtures for the metadata stripping write paths. They build real
 * decodable images so a test exercises the same parsing the server does.
 */

/** TIFF IFD0 with an orientation tag and a GPS IFD pointer, in either orientation. */
function exifTiffWithGps(orientation: number): Uint8Array {
    const bytes: number[] = []
    const push16 = (value: number) => bytes.push(value & 0xff, (value >> 8) & 0xff)
    const push32 = (value: number) =>
        bytes.push(value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >> 24) & 0xff)
    bytes.push(0x49, 0x49)
    push16(42)
    push32(8)
    push16(2)
    push16(0x0112)
    push16(3)
    push32(1)
    push16(orientation)
    push16(0)
    push16(0x8825)
    push16(4)
    push32(1)
    push32(38)
    push32(0)
    push16(2)
    push16(0x0001)
    push16(2)
    push32(2)
    bytes.push(0x4e, 0x00, 0x00, 0x00)
    push16(0x0002)
    push16(5)
    push32(3)
    push32(68)
    push32(0)
    push32(48)
    push32(1)
    push32(51)
    push32(1)
    push32(0)
    push32(1)
    return new Uint8Array(bytes)
}

/** A JPEG carrying an APP1 EXIF segment with GPS data and the given orientation. */
export async function jpegWithGps(orientation = 1): Promise<Uint8Array> {
    const plain = new Uint8Array(
        await (
            await new Bun.Image(new Blob([previewFixturePng(3, 2)])).jpeg({ quality: 95 }).blob()
        ).arrayBuffer()
    )
    const tiff = exifTiffWithGps(orientation)
    const segment = new Uint8Array(10 + tiff.byteLength)
    segment[0] = 0xff
    segment[1] = 0xe1
    new DataView(segment.buffer).setUint16(2, segment.byteLength - 2)
    segment.set(new TextEncoder().encode('Exif\0\0'), 4)
    segment.set(tiff, 10)
    const out = new Uint8Array(2 + segment.byteLength + plain.byteLength - 2)
    out.set(plain.subarray(0, 2), 0)
    out.set(segment, 2)
    out.set(plain.subarray(2), 2 + segment.byteLength)
    return out
}

/** True while an APP1 segment is reachable before the scan data. */
export function jpegHasExifSegment(bytes: Uint8Array): boolean {
    let offset = 2
    while (offset + 3 < bytes.byteLength && bytes[offset] === 0xff) {
        const marker = bytes[offset + 1]!
        if (marker === 0xda || marker === 0xd9) return false
        if (marker === 0xe1) return true
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
            offset += 2
            continue
        }
        offset += 2 + ((bytes[offset + 2]! << 8) | bytes[offset + 3]!)
    }
    return false
}

function crc32(data: Uint8Array): number {
    let crc = 0xffffffff
    for (const byte of data) {
        crc ^= byte
        for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
    return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(name: string, data: Uint8Array): Uint8Array {
    const out = new Uint8Array(12 + data.byteLength)
    const view = new DataView(out.buffer)
    view.setUint32(0, data.byteLength)
    out.set(new TextEncoder().encode(name), 4)
    out.set(data, 8)
    view.setUint32(8 + data.byteLength, crc32(out.subarray(4, 8 + data.byteLength)))
    return out
}

function insertBeforeChunk(host: Uint8Array, wanted: string, chunks: Uint8Array[]): Uint8Array {
    const view = new DataView(host.buffer, host.byteOffset)
    let offset = 8
    while (offset + 12 <= host.byteLength) {
        const length = view.getUint32(offset)
        const type = new TextDecoder().decode(host.subarray(offset + 4, offset + 8))
        if (type === wanted) break
        offset += 12 + length
    }
    const parts = [host.subarray(0, offset), ...chunks, host.subarray(offset)]
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0))
    let cursor = 0
    for (const part of parts) {
        out.set(part, cursor)
        cursor += part.byteLength
    }
    return out
}

/** An animated PNG carrying a text chunk that the lossless stripper would remove. */
export function animatedPngWithText(width = 4, height = 2): Uint8Array {
    const control = new Uint8Array(8)
    const view = new DataView(control.buffer)
    view.setUint32(0, 2)
    view.setUint32(4, 0)
    const text = pngChunk('tEXt', new TextEncoder().encode('GPSLatitude\0North 48 degrees'))
    return insertBeforeChunk(previewFixturePng(width, height), 'IDAT', [
        pngChunk('acTL', control),
        text,
    ])
}

/** A decodable PNG whose final chunk is missing, so parsing bails with nothing to remove. */
export function pngWithoutEndChunk(width = 4, height = 2): Uint8Array<ArrayBuffer> {
    const complete = previewFixturePng(width, height)
    const truncated = new Uint8Array(complete.byteLength - 12)
    truncated.set(complete.subarray(0, truncated.byteLength))
    return truncated
}
