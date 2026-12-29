// cspell:words xmpmeta
import { describe, expect, it } from 'bun:test'
import { deflateSync } from 'node:zlib'

import { canStripImageMetadata, stripImageMetadata } from './image-metadata'

const crcTable = (() => {
    const table = new Int32Array(256)
    for (let n = 0; n < 256; n++) {
        let c = n
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
        table[n] = c
    }
    return table
})()

function crc32(data: Uint8Array): number {
    let c = 0xffffffff
    for (const b of data) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
    const length = new Uint8Array(4)
    new DataView(length.buffer).setUint32(0, data.length)
    const typeBytes = new TextEncoder().encode(type)
    const crc = new Uint8Array(4)
    new DataView(crc.buffer).setUint32(0, crc32(new Uint8Array([...typeBytes, ...data])))
    return new Uint8Array([...length, ...typeBytes, ...data, ...crc])
}

async function smallPng(extraChunks: readonly Uint8Array[] = []): Promise<Uint8Array> {
    const raw = new Uint8Array([
        0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 255, 255, 0, 0, 255, 255, 255, 0, 255,
    ])
    const ihdr = new Uint8Array(13)
    const view = new DataView(ihdr.buffer)
    view.setUint32(0, 3)
    view.setUint32(4, 2)
    ihdr[8] = 8
    ihdr[9] = 2
    const parts = [
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        pngChunk('IHDR', ihdr),
        ...extraChunks,
        pngChunk('IDAT', deflateSync(raw)),
        pngChunk('IEND', new Uint8Array()),
    ]
    const total = parts.reduce((sum, part) => sum + part.byteLength, 0)
    const out = new Uint8Array(total)
    let offset = 0
    for (const part of parts) {
        out.set(part, offset)
        offset += part.byteLength
    }
    return out
}

/** Little-endian TIFF: IFD0 with orientation + GPS pointer, GPS IFD with a latitude. */
function exifTiff(orientation: number): Uint8Array {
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

async function jpegWithExif(orientation: number): Promise<Uint8Array> {
    const png = await smallPng()
    const plain = new Uint8Array(
        await (await new Bun.Image(new Blob([png])).jpeg({ quality: 95 }).blob()).arrayBuffer()
    )
    const tiff = exifTiff(orientation)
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

function jpegSegmentMarkers(bytes: Uint8Array): number[] {
    const markers: number[] = []
    let offset = 2
    while (offset + 1 < bytes.byteLength) {
        if (bytes[offset] !== 0xff) break
        let markerOffset = offset + 1
        while (bytes[markerOffset] === 0xff) markerOffset += 1
        const marker = bytes[markerOffset]!
        markers.push(marker)
        if (marker === 0xda || marker === 0xd9) break
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
            offset = markerOffset + 1
            continue
        }
        const length = (bytes[markerOffset + 1]! << 8) | bytes[markerOffset + 2]!
        offset = markerOffset + 1 + length
    }
    return markers
}

function bytesFromSos(bytes: Uint8Array): Uint8Array {
    for (let index = 0; index + 1 < bytes.byteLength; index += 1) {
        if (bytes[index] === 0xff && bytes[index + 1] === 0xda) return bytes.subarray(index)
    }
    return new Uint8Array()
}

function pngChunkTypes(bytes: Uint8Array): string[] {
    const types: string[] = []
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let offset = 8
    while (offset + 12 <= bytes.byteLength) {
        const length = view.getUint32(offset)
        types.push(new TextDecoder().decode(bytes.subarray(offset + 4, offset + 8)))
        offset += 12 + length
    }
    return types
}

function webpChunkTypes(bytes: Uint8Array): string[] {
    const types: string[] = []
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let offset = 12
    while (offset + 8 <= bytes.byteLength) {
        const type = new TextDecoder().decode(bytes.subarray(offset, offset + 4))
        const size = view.getUint32(offset + 4, true)
        types.push(type)
        offset += 8 + size + (size % 2)
    }
    return types
}

function webpWithChunk(bytes: Uint8Array, type: string, data: Uint8Array): Uint8Array {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const kept: Uint8Array[] = []
    let offset = 12
    while (offset + 8 <= bytes.byteLength) {
        const size = view.getUint32(offset + 4, true)
        const end = offset + 8 + size + (size % 2)
        kept.push(bytes.subarray(offset, end))
        offset = end
    }
    const sizeField = new Uint8Array(4)
    new DataView(sizeField.buffer).setUint32(0, data.byteLength, true)
    const extra = new Uint8Array(8 + data.byteLength + (data.byteLength % 2))
    extra.set(new TextEncoder().encode(type), 0)
    extra.set(sizeField, 4)
    extra.set(data, 8)
    kept.push(extra)
    const bodyParts = [new TextEncoder().encode('WEBP'), ...kept]
    const bodyLength = bodyParts.reduce((sum, part) => sum + part.byteLength, 0)
    const header = new Uint8Array(8)
    header.set(new TextEncoder().encode('RIFF'))
    new DataView(header.buffer).setUint32(4, bodyLength, true)
    const out = new Uint8Array(8 + bodyLength)
    out.set(header, 0)
    let at = 8
    for (const part of bodyParts) {
        out.set(part, at)
        at += part.byteLength
    }
    return out
}

function jpegSegment(marker: number, payload: Uint8Array): Uint8Array {
    const segment = new Uint8Array(4 + payload.byteLength)
    segment[0] = 0xff
    segment[1] = marker
    new DataView(segment.buffer).setUint16(2, payload.byteLength + 2)
    segment.set(payload, 4)
    return segment
}

async function jpegWithSegments(segments: readonly Uint8Array[]): Promise<Uint8Array> {
    const png = await smallPng()
    const plain = new Uint8Array(
        await (await new Bun.Image(new Blob([png])).jpeg({ quality: 95 }).blob()).arrayBuffer()
    )
    const extra = segments.reduce((sum, segment) => sum + segment.byteLength, 0)
    const out = new Uint8Array(2 + extra + plain.byteLength - 2)
    out.set(plain.subarray(0, 2), 0)
    let offset = 2
    for (const segment of segments) {
        out.set(segment, offset)
        offset += segment.byteLength
    }
    out.set(plain.subarray(2), offset)
    return out
}

/** Prepend a VP8X chunk advertising EXIF, XMP, and animation features. */
function webpWithVp8xFlags(bytes: Uint8Array): Uint8Array {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const chunks: Uint8Array[] = []
    let offset = 12
    while (offset + 8 <= bytes.byteLength) {
        const size = view.getUint32(offset + 4, true)
        chunks.push(bytes.subarray(offset, offset + 8 + size + (size % 2)))
        offset += 8 + size + (size % 2)
    }
    const vp8x = new Uint8Array(18)
    vp8x.set(new TextEncoder().encode('VP8X'))
    new DataView(vp8x.buffer).setUint32(4, 10, true)
    vp8x[8] = 0x08 | 0x04 | 0x02
    vp8x[12] = 2
    vp8x[15] = 1
    const bodyParts = [new TextEncoder().encode('WEBP'), vp8x, ...chunks]
    const bodyLength = bodyParts.reduce((sum, part) => sum + part.byteLength, 0)
    const header = new Uint8Array(8)
    header.set(new TextEncoder().encode('RIFF'))
    new DataView(header.buffer).setUint32(4, bodyLength, true)
    const out = new Uint8Array(8 + bodyLength)
    out.set(header, 0)
    let at = 8
    for (const part of bodyParts) {
        out.set(part, at)
        at += part.byteLength
    }
    return out
}

/** The full bytes of the first PNG chunk of a type, header and CRC included. */
function pngChunkRange(bytes: Uint8Array, wanted: string): Uint8Array {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let offset = 8
    while (offset + 12 <= bytes.byteLength) {
        const length = view.getUint32(offset)
        const type = new TextDecoder().decode(bytes.subarray(offset + 4, offset + 8))
        if (type === wanted) return bytes.subarray(offset, offset + 12 + length)
        offset += 12 + length
    }
    throw new Error(`no PNG chunk ${wanted}`)
}

/** The full bytes of the first WebP chunk of a type, header and padding included. */
function webpChunkRange(bytes: Uint8Array, wanted: string): Uint8Array {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let offset = 12
    while (offset + 8 <= bytes.byteLength) {
        const type = new TextDecoder().decode(bytes.subarray(offset, offset + 4))
        const size = view.getUint32(offset + 4, true)
        const end = offset + 8 + size + (size % 2)
        if (type === wanted) return bytes.subarray(offset, end)
        offset = end
    }
    throw new Error(`no WebP chunk ${wanted}`)
}

function webpVp8xFlags(bytes: Uint8Array): number {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let offset = 12
    while (offset + 8 <= bytes.byteLength) {
        const type = new TextDecoder().decode(bytes.subarray(offset, offset + 4))
        const size = view.getUint32(offset + 4, true)
        if (type === 'VP8X') return bytes[offset + 8]!
        offset += 8 + size + (size % 2)
    }
    throw new Error('no VP8X chunk')
}

describe('stripImageMetadata', () => {
    it('removes GPS EXIF and applies a 90 degree orientation correction to JPEG', async () => {
        const input = await jpegWithExif(6)
        const stripped = await stripImageMetadata(input, 'jpeg')
        expect(stripped.changed).toBe(true)
        expect(stripped.width).toBe(2)
        expect(stripped.height).toBe(3)
        expect(jpegSegmentMarkers(stripped.bytes)).not.toContain(0xe1)
        const metadata = await new Bun.Image(new Blob([stripped.bytes])).metadata()
        expect(metadata.width).toBe(2)
        expect(metadata.height).toBe(3)
    })

    it('turns still PNG and WebP pixels upright before removing EXIF', async () => {
        const png = await smallPng([pngChunk('eXIf', exifTiff(6))])
        const still = new Uint8Array(
            await (await new Bun.Image(await smallPng()).webp().blob()).arrayBuffer()
        )
        const portrait = (data: Uint8Array) => {
            const bytes = webpWithVp8xFlags(webpWithChunk(still, 'EXIF', data))
            bytes[20] = 0x08 // EXIF only
            return bytes
        }
        for (const [format, bytes] of [
            ['png', png],
            ['webp', portrait(exifTiff(8))],
            ['webp', portrait(Buffer.concat([Buffer.from('Exif\0\0'), exifTiff(5)]))],
        ] as const) {
            const stripped = await stripImageMetadata(bytes, format)
            expect(await new Bun.Image(stripped.bytes).metadata()).toMatchObject({
                width: 2,
                height: 3,
            })
            if (format === 'png') expect(pngChunkTypes(stripped.bytes)).not.toContain('eXIf')
            else expect(webpChunkTypes(stripped.bytes)).not.toContain('EXIF')
        }
    })

    it('removes GPS EXIF losslessly when orientation is already upright', async () => {
        const input = await jpegWithExif(1)
        const stripped = await stripImageMetadata(input, 'jpeg')
        expect(stripped.changed).toBe(true)
        expect(stripped.width).toBeNull()
        expect(jpegSegmentMarkers(stripped.bytes)).not.toContain(0xe1)
        expect(bytesFromSos(stripped.bytes)).toEqual(bytesFromSos(input))
        const metadata = await new Bun.Image(new Blob([stripped.bytes])).metadata()
        expect(metadata.width).toBe(3)
        expect(metadata.height).toBe(2)
    })

    it('removes PNG text chunks that can carry location strings', async () => {
        const text = new TextEncoder().encode('GPSLatitude\0North 48 degrees')
        const input = await smallPng([pngChunk('tEXt', text)])
        const stripped = await stripImageMetadata(input, 'png')
        expect(stripped.changed).toBe(true)
        expect(pngChunkTypes(stripped.bytes)).not.toContain('tEXt')
        expect(pngChunkTypes(stripped.bytes)).toContain('IDAT')
    })

    it('leaves a clean PNG byte-identical', async () => {
        const input = await smallPng()
        const stripped = await stripImageMetadata(input, 'png')
        expect(stripped.changed).toBe(false)
        expect(stripped.bytes).toBe(input)
    })

    it('removes the WebP EXIF chunk', async () => {
        const png = await smallPng()
        const webp = new Uint8Array(
            await (await new Bun.Image(new Blob([png])).webp({ quality: 95 }).blob()).arrayBuffer()
        )
        const input = webpWithChunk(webp, 'EXIF', exifTiff(1))
        const stripped = await stripImageMetadata(input, 'webp')
        expect(stripped.changed).toBe(true)
        expect(webpChunkTypes(stripped.bytes)).not.toContain('EXIF')
        const metadata = await new Bun.Image(new Blob([stripped.bytes])).metadata()
        expect(metadata.width).toBe(3)
        expect(metadata.height).toBe(2)
    })

    it('removes XMP-only JPEG application segments without touching pixels', async () => {
        const input = await jpegWithSegments([
            jpegSegment(
                0xe1,
                new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>GPS</x:xmpmeta>')
            ),
        ])
        const stripped = await stripImageMetadata(input, 'jpeg')
        expect(stripped.changed).toBe(true)
        expect(jpegSegmentMarkers(stripped.bytes)).not.toContain(0xe1)
        expect(bytesFromSos(stripped.bytes)).toEqual(bytesFromSos(input))
    })

    it('removes APP13 and comment segments from JPEG', async () => {
        const input = await jpegWithSegments([
            jpegSegment(0xed, new TextEncoder().encode('Photoshop 3.0\0created at home')),
            jpegSegment(0xfe, new TextEncoder().encode('GPS 48.85, 2.35')),
        ])
        const stripped = await stripImageMetadata(input, 'jpeg')
        expect(stripped.changed).toBe(true)
        expect(jpegSegmentMarkers(stripped.bytes)).not.toContain(0xed)
        expect(jpegSegmentMarkers(stripped.bytes)).not.toContain(0xfe)
        expect(bytesFromSos(stripped.bytes)).toEqual(bytesFromSos(input))
    })

    it('drops an appended second image after the primary EOI', async () => {
        const primary = await jpegWithSegments([])
        const appended = await jpegWithExif(1)
        const input = new Uint8Array(primary.byteLength + appended.byteLength)
        input.set(primary, 0)
        input.set(appended, primary.byteLength)
        const stripped = await stripImageMetadata(input, 'jpeg')
        expect(stripped.changed).toBe(true)
        expect(stripped.bytes.byteLength).toBe(primary.byteLength)
        expect(jpegSegmentMarkers(stripped.bytes)).not.toContain(0xe1)
        const metadata = await new Bun.Image(new Blob([stripped.bytes])).metadata()
        expect(metadata.width).toBe(3)
        expect(metadata.height).toBe(2)
    })

    it('removes PNG eXIf, zTXt, and iTXt chunks', async () => {
        const input = await smallPng([
            pngChunk('eXIf', exifTiff(1)),
            pngChunk(
                'zTXt',
                new Uint8Array([
                    ...new TextEncoder().encode('GPS'),
                    0,
                    0,
                    ...deflateSync(new TextEncoder().encode('48.85, 2.35')),
                ])
            ),
            pngChunk(
                'iTXt',
                new Uint8Array([
                    ...new TextEncoder().encode('GPS'),
                    0,
                    0,
                    0,
                    0,
                    0,
                    ...new TextEncoder().encode('48.85, 2.35'),
                ])
            ),
        ])
        const stripped = await stripImageMetadata(input, 'png')
        expect(stripped.changed).toBe(true)
        const types = pngChunkTypes(stripped.bytes)
        expect(types).not.toContain('eXIf')
        expect(types).not.toContain('zTXt')
        expect(types).not.toContain('iTXt')
        expect(types).toContain('IDAT')
    })

    it('removes the WebP XMP chunk and clears its VP8X flags', async () => {
        const png = await smallPng()
        const plain = new Uint8Array(
            await (await new Bun.Image(new Blob([png])).webp({ quality: 95 }).blob()).arrayBuffer()
        )
        const withXmp = webpWithChunk(
            plain,
            'XMP ',
            new TextEncoder().encode('<x:xmpmeta>GPS</x:xmpmeta>')
        )
        const input = webpWithVp8xFlags(withXmp)
        const stripped = await stripImageMetadata(input, 'webp')
        expect(stripped.changed).toBe(true)
        expect(webpChunkTypes(stripped.bytes)).not.toContain('XMP ')
        const flags = webpVp8xFlags(stripped.bytes)
        expect(flags & 0x08).toBe(0)
        expect(flags & 0x04).toBe(0)
        expect(flags & 0x02).toBe(0x02)
    })

    it('strips an animated WebP losslessly without re-encoding its frames', async () => {
        const png = await smallPng()
        const plain = new Uint8Array(
            await (await new Bun.Image(new Blob([png])).webp({ quality: 95 }).blob()).arrayBuffer()
        )
        // A real animated file: VP8X + ANIM + one ANMF frame carrying the
        // still frame's VP8 data, so the result must decode.
        const frameChunk = ['VP8 ', 'VP8L']
            .map(type => {
                try {
                    return webpChunkRange(plain, type)
                } catch {
                    return null
                }
            })
            .find(chunk => chunk !== null)!
        const frameHeader = new Uint8Array(16)
        // 24-bit little-endian fields: width-1, height-1, duration.
        frameHeader[6] = 2
        frameHeader[9] = 1
        frameHeader[12] = 100
        const frame = new Uint8Array(16 + frameChunk.byteLength)
        frame.set(frameHeader, 0)
        frame.set(frameChunk, 16)
        const webpChunk = (type: string, data: Uint8Array): Uint8Array => {
            const out = new Uint8Array(8 + data.byteLength + (data.byteLength % 2))
            out.set(new TextEncoder().encode(type), 0)
            new DataView(out.buffer).setUint32(4, data.byteLength, true)
            out.set(data, 8)
            return out
        }
        const bodyParts = [
            new TextEncoder().encode('WEBP'),
            webpChunk('ANIM', new Uint8Array(6)),
            webpChunk('ANMF', frame),
            webpChunk('EXIF', exifTiff(6)),
        ]
        const bodyLength = bodyParts.reduce((sum, part) => sum + part.byteLength, 0)
        const assembled = new Uint8Array(8 + bodyLength)
        assembled.set(new TextEncoder().encode('RIFF'), 0)
        new DataView(assembled.buffer).setUint32(4, bodyLength, true)
        let at = 8
        for (const part of bodyParts) {
            assembled.set(part, at)
            at += part.byteLength
        }
        const input = webpWithVp8xFlags(assembled)
        const stripped = await stripImageMetadata(input, 'webp', { animated: true })
        expect(stripped.changed).toBe(true)
        // No re-encode happened: the orientation correction is the only
        // path that reports post-correction dimensions.
        expect(stripped.width).toBeNull()
        expect(stripped.height).toBeNull()
        const types = webpChunkTypes(stripped.bytes)
        expect(types).not.toContain('EXIF')
        expect(types).toContain('ANMF')
        const flags = webpVp8xFlags(stripped.bytes)
        expect(flags & 0x02).toBe(0x02)
        expect(flags & (0x08 | 0x04)).toBe(0)
        // The frame chunk survives byte-identical, and the result still
        // decodes: Bun reads the animated canvas metadata even though its
        // pixel decoder does not render WebP frames.
        expect(webpChunkRange(stripped.bytes, 'ANMF')).toEqual(webpChunkRange(input, 'ANMF'))
        const decoded = await new Bun.Image(new Blob([stripped.bytes])).metadata()
        expect({ width: decoded.width, height: decoded.height }).toEqual({ width: 3, height: 2 })
    })

    it('strips an animated PNG losslessly, keeping its animation chunks', async () => {
        const frameControl = new Uint8Array(26)
        const view = new DataView(frameControl.buffer)
        view.setUint32(0, 0)
        view.setUint32(4, 3)
        view.setUint32(8, 2)
        const input = await smallPng([
            pngChunk('acTL', new Uint8Array(8)),
            pngChunk('fcTL', frameControl),
            pngChunk('eXIf', exifTiff(6)),
        ])
        const stripped = await stripImageMetadata(input, 'png', { animated: true })
        expect(stripped.changed).toBe(true)
        expect(stripped.width).toBeNull()
        const types = pngChunkTypes(stripped.bytes)
        expect(types).toContain('acTL')
        expect(types).toContain('fcTL')
        expect(types).toContain('IDAT')
        expect(types).not.toContain('eXIf')
        // Every frame-carrying chunk is byte-identical, and the result
        // still decodes as an image of the canvas size.
        for (const type of ['acTL', 'fcTL', 'IDAT']) {
            expect(pngChunkRange(stripped.bytes, type)).toEqual(pngChunkRange(input, type))
        }
        const decoded = await new Bun.Image(new Blob([stripped.bytes])).metadata()
        expect({ width: decoded.width, height: decoded.height }).toEqual({ width: 3, height: 2 })
        const pixels = await new Bun.Image(new Blob([stripped.bytes])).png().blob()
        expect(pixels.size).toBeGreaterThan(0)
    })

    it('throws on truncated input that carries metadata', async () => {
        const jpeg = await jpegWithExif(1)
        await expect(
            stripImageMetadata(jpeg.subarray(0, Math.floor(jpeg.byteLength / 2)), 'jpeg')
        ).rejects.toThrow()
    })

    it('passes truncated clean input through byte-identical with a bail flag', async () => {
        const png = await smallPng()
        const truncatedPng = png.subarray(0, png.byteLength - 8)
        const strippedPng = await stripImageMetadata(truncatedPng, 'png')
        expect(strippedPng.changed).toBe(false)
        expect(strippedPng.parseBailed).toBe(true)
        expect(strippedPng.bytes).toBe(truncatedPng)

        // A header-only PNG (signature plus IHDR, as synthetic upload
        // fixtures use) has no metadata to remove and must not change.
        const headerOnlyPng = png.subarray(0, 33)
        const strippedHeader = await stripImageMetadata(headerOnlyPng, 'png')
        expect(strippedHeader.changed).toBe(false)
        expect(strippedHeader.parseBailed).toBe(true)
        expect(strippedHeader.bytes).toBe(headerOnlyPng)

        const webp = new Uint8Array(
            await (
                await new Bun.Image(new Blob([await smallPng()])).webp({ quality: 95 }).blob()
            ).arrayBuffer()
        )
        const truncatedWebp = webp.subarray(0, webp.byteLength - 3)
        const strippedWebp = await stripImageMetadata(truncatedWebp, 'webp')
        expect(strippedWebp.changed).toBe(false)
        expect(strippedWebp.parseBailed).toBe(true)
        expect(strippedWebp.bytes).toBe(truncatedWebp)
    })

    it('refuses formats outside the still image set', async () => {
        await expect(stripImageMetadata(new Uint8Array([1, 2, 3]), 'gif')).rejects.toThrow()
        expect(canStripImageMetadata('jpeg')).toBe(true)
        expect(canStripImageMetadata('png')).toBe(true)
        expect(canStripImageMetadata('webp')).toBe(true)
        expect(canStripImageMetadata('heic')).toBe(false)
        expect(canStripImageMetadata('mp4')).toBe(false)
    })

    // A chunk length with bit 31 set is a valid unsigned 32-bit number. Read as
    // a signed int32 it is negative, the walker advances by zero and every strip
    // queued behind it waits forever, so these two inputs are the whole denial
    // of service: no pixels, no metadata, just a header.
    it('terminates on a PNG chunk whose length has bit 31 set', async () => {
        const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
        const header = new Uint8Array(8)
        new DataView(header.buffer).setUint32(0, 0xff_ff_ff_f4)
        header.set(new TextEncoder().encode('IDAT'), 4)
        const input = new Uint8Array([...signature, ...header, 0, 0, 0, 0])

        const stripped = await stripImageMetadata(input, 'png')
        expect(stripped.parseBailed).toBe(true)
        expect(stripped.changed).toBe(false)
        expect(stripped.bytes).toBe(input)
    })

    it('terminates on a WebP chunk whose size has bit 31 set', async () => {
        const header = new Uint8Array(12)
        header.set(new TextEncoder().encode('RIFF'), 0)
        new DataView(header.buffer).setUint32(4, 4, true)
        header.set(new TextEncoder().encode('WEBP'), 8)
        const chunk = new Uint8Array(8)
        chunk.set(new TextEncoder().encode('VP8 '), 0)
        new DataView(chunk.buffer).setUint32(4, 0xff_ff_ff_f8, true)
        const input = new Uint8Array([...header, ...chunk])

        const stripped = await stripImageMetadata(input, 'webp')
        expect(stripped.parseBailed).toBe(true)
        expect(stripped.changed).toBe(false)
        expect(stripped.bytes).toBe(input)
    })
})
