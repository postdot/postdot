import { describe, expect, it } from 'bun:test'

import {
    base64ToBytes,
    bytesToBase64,
    imageFormatFor,
    isStrippableImage,
    stripImageMetadataBytes,
    type StrippableImageFormat,
} from './media-metadata'

const GPS_TEXT = 'GPSLatitude=51.5N,0.12W'

function bytesOf(parts: readonly (readonly number[] | string)[]): Uint8Array {
    const flat: number[] = []
    for (const part of parts) {
        if (typeof part === 'string') {
            for (const character of part) flat.push(character.charCodeAt(0))
            continue
        }
        flat.push(...part)
    }
    return new Uint8Array(flat)
}

interface JpegSegment {
    readonly marker: number
    readonly payload: Uint8Array
}

/** Build a JPEG out of real segments, so the walker sees the structure it reads. */
function jpegOf(segments: readonly JpegSegment[]): Uint8Array {
    const parts: number[] = [0xff, 0xd8]
    for (const segment of segments) {
        const length = segment.payload.byteLength + 2
        parts.push(0xff, segment.marker, (length >> 8) & 0xff, length & 0xff)
        parts.push(...segment.payload)
    }
    parts.push(0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00)
    parts.push(0x12, 0x34, 0x56, 0x78, 0xff, 0xd9)
    return new Uint8Array(parts)
}

/** Big-endian EXIF with an orientation tag, a dangling GPS pointer and a GPS blob. */
function exifPayload(orientation: number | null): Uint8Array {
    const entries: number[] = []
    if (orientation !== null) {
        entries.push(0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00)
    }
    entries.push(0x88, 0x25, 0x00, 0x04, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00)
    const count = entries.length / 12
    return bytesOf([
        'Exif\u0000\u0000',
        [0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08],
        [(count >> 8) & 0xff, count & 0xff],
        entries,
        [0x00, 0x00, 0x00, 0x00],
        GPS_TEXT,
    ])
}

/** Big-endian EXIF whose IFD0 pointer the caller chooses, to test bad offsets. */
function exifWithDirectoryPointer(pointer: readonly number[]): Uint8Array {
    return bytesOf([
        'Exif\u0000\u0000',
        [0x4d, 0x4d, 0x00, 0x2a],
        pointer,
        // One orientation entry, read only when the pointer lands in the segment.
        [0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00],
        [0x00, 0x00, 0x00, 0x00],
    ])
}

function contains(bytes: Uint8Array, text: string): boolean {
    const first = text.charCodeAt(0)
    for (let start = 0; start <= bytes.byteLength - text.length; start += 1) {
        if (bytes[start] !== first) continue
        let matches = true
        for (let index = 0; index < text.length; index += 1) {
            if (bytes[start + index] !== text.charCodeAt(index)) {
                matches = false
                break
            }
        }
        if (matches) return true
    }
    return false
}

function indexOfBytes(bytes: Uint8Array, needle: readonly number[]): number {
    for (let start = 0; start <= bytes.byteLength - needle.length; start += 1) {
        let matches = true
        for (let index = 0; index < needle.length; index += 1) {
            if (bytes[start + index] !== needle[index]) {
                matches = false
                break
            }
        }
        if (matches) return start
    }
    return -1
}

const JFIF = new Uint8Array([0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00])
const DQT = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04])
const SOF0 = new Uint8Array([0x08, 0x00, 0x08, 0x00, 0x08, 0x01, 0x01, 0x11, 0x00])

function jpegWithPrivacyMetadata(orientation: number | null): Uint8Array {
    return jpegOf([
        { marker: 0xe0, payload: JFIF },
        { marker: 0xe1, payload: exifPayload(orientation) },
        {
            marker: 0xe1,
            payload: bytesOf(['http://ns.adobe.com/xap/1.0/\u0000', '<x:xmpmeta/>']),
        },
        { marker: 0xed, payload: bytesOf(['Photoshop 3.0\u0000', 'IPTC credit']) },
        { marker: 0xfe, payload: bytesOf(['shot by a phone']) },
        { marker: 0xdb, payload: DQT },
        { marker: 0xc0, payload: SOF0 },
    ])
}

describe('stripImageMetadataBytes on a JPEG', () => {
    it('drops EXIF, XMP, IPTC and comments and keeps every image segment', () => {
        const input = jpegWithPrivacyMetadata(1)
        const stripped = stripImageMetadataBytes(input, 'jpeg')
        expect(stripped.changed).toBe(true)
        expect(contains(stripped.bytes, GPS_TEXT)).toBe(false)
        expect(contains(stripped.bytes, 'Exif')).toBe(false)
        expect(contains(stripped.bytes, 'ns.adobe.com/xap')).toBe(false)
        expect(contains(stripped.bytes, 'Photoshop 3.0')).toBe(false)
        expect(contains(stripped.bytes, 'shot by a phone')).toBe(false)
        expect(contains(stripped.bytes, 'JFIF')).toBe(true)
        expect(contains(stripped.bytes, 'IPTC credit')).toBe(false)
        // The scan and its entropy-coded data survive byte for byte.
        expect(stripped.bytes.subarray(stripped.bytes.byteLength - 6)).toEqual(
            new Uint8Array([0x12, 0x34, 0x56, 0x78, 0xff, 0xd9])
        )
        expect(stripped.bytes[0]).toBe(0xff)
        expect(stripped.bytes[1]).toBe(0xd8)
    })

    it('keeps the orientation and nothing else when the image needs a rotation', () => {
        const stripped = stripImageMetadataBytes(jpegWithPrivacyMetadata(6), 'jpeg')
        expect(contains(stripped.bytes, GPS_TEXT)).toBe(false)
        // A minimal APP1: length 0x22, one orientation entry, no trailing IFD.
        const segment = indexOfBytes(stripped.bytes, [0xff, 0xe1, 0x00, 0x22])
        expect(segment).toBeGreaterThan(0)
        const payload = segment + 4
        expect(stripped.bytes[payload]).toBe(0x45) // "Exif
        expect(stripped.bytes[payload + 6]).toBe(0x49) // TIFF, little endian
        expect(stripped.bytes[payload + 14]).toBe(0x01) // one IFD0 entry
        expect(stripped.bytes[payload + 16]).toBe(0x12) // tag 0x0112
        expect(stripped.bytes[payload + 17]).toBe(0x01)
        expect(stripped.bytes[payload + 24]).toBe(6) // the orientation itself
        expect(stripped.bytes[payload + 28]).toBe(0x00) // no second IFD
        // A second pass rebuilds the same file: nothing else is left to remove.
        const twice = stripImageMetadataBytes(stripped.bytes, 'jpeg')
        expect(twice.bytes).toEqual(stripped.bytes)
    })

    it('passes a clean image through without copying it', () => {
        const clean = jpegOf([
            { marker: 0xe0, payload: JFIF },
            { marker: 0xdb, payload: DQT },
            { marker: 0xc0, payload: SOF0 },
        ])
        const stripped = stripImageMetadataBytes(clean, 'jpeg')
        expect(stripped.changed).toBe(false)
        expect(stripped.bytes).toBe(clean)
    })

    it('refuses a truncated image that still carries metadata', () => {
        const truncated = jpegWithPrivacyMetadata(1).subarray(0, 40)
        expect(() => stripImageMetadataBytes(truncated, 'jpeg')).toThrow()
    })

    it('passes a truncated image with no metadata signature through', () => {
        const truncated = jpegOf([{ marker: 0xdb, payload: DQT }]).subarray(0, 6)
        const stripped = stripImageMetadataBytes(truncated, 'jpeg')
        expect(stripped.changed).toBe(false)
    })

    it('drops the Extended XMP segment a large payload is split into', () => {
        const input = jpegOf([
            { marker: 0xe0, payload: JFIF },
            {
                marker: 0xe1,
                payload: bytesOf([
                    'http://ns.adobe.com/xmp/extension/\u0000',
                    'D8A1F4B0C29E4A7F8B3C6D02E5A91F47',
                    GPS_TEXT,
                ]),
            },
            { marker: 0xdb, payload: DQT },
            { marker: 0xc0, payload: SOF0 },
        ])
        const stripped = stripImageMetadataBytes(input, 'jpeg')
        expect(stripped.changed).toBe(true)
        expect(contains(stripped.bytes, 'ns.adobe.com/xmp/extension')).toBe(false)
        expect(contains(stripped.bytes, GPS_TEXT)).toBe(false)
        expect(contains(stripped.bytes, 'JFIF')).toBe(true)
        // A broken file still carrying the signature is refused, not uploaded.
        expect(() => stripImageMetadataBytes(input.subarray(0, 60), 'jpeg')).toThrow()
    })

    it('reads an EXIF directory only when its pointer lands inside the segment', () => {
        const kept = stripImageMetadataBytes(
            jpegOf([{ marker: 0xe1, payload: exifWithDirectoryPointer([0x00, 0x00, 0x00, 0x08]) }]),
            'jpeg'
        )
        expect(indexOfBytes(kept.bytes, [0xff, 0xe1, 0x00, 0x22])).toBeGreaterThan(0)

        // 0xfffffff8 is -8 as a signed offset, so the directory would land in
        // the bytes before the TIFF header and read a length field as a count.
        for (const pointer of [
            [0xff, 0xff, 0xff, 0xf8],
            [0x00, 0x00, 0x00, 0x02],
        ]) {
            const stripped = stripImageMetadataBytes(
                jpegOf([{ marker: 0xe1, payload: exifWithDirectoryPointer(pointer) }]),
                'jpeg'
            )
            expect(stripped.changed).toBe(true)
            expect(contains(stripped.bytes, 'Exif')).toBe(false)
            // No orientation was read, so no minimal EXIF block was written.
            expect(indexOfBytes(stripped.bytes, [0xff, 0xe1, 0x00, 0x22])).toBe(-1)
        }
    })
})

function pngChunk(type: string, data: readonly number[]): number[] {
    const length = data.length
    return [
        (length >>> 24) & 0xff,
        (length >>> 16) & 0xff,
        (length >>> 8) & 0xff,
        length & 0xff,
        ...[...type].map(character => character.charCodeAt(0)),
        ...data,
        0xde,
        0xad,
        0xbe,
        0xef,
    ]
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function pngOf(chunks: readonly (readonly number[])[]): Uint8Array {
    return new Uint8Array([...PNG_SIGNATURE, ...chunks.flat()])
}

describe('stripImageMetadataBytes on a PNG', () => {
    const ihdr = pngChunk('IHDR', [0, 0, 0, 8, 0, 0, 0, 8, 8, 6, 0, 0, 0])
    const idat = pngChunk('IDAT', [1, 2, 3])
    const iend = pngChunk('IEND', [])

    it('drops the EXIF, text and timestamp chunks and keeps the image chunks', () => {
        const input = pngOf([
            ihdr,
            pngChunk(
                'tEXt',
                [...'Author\u0000phone'].map(character => character.charCodeAt(0))
            ),
            pngChunk('eXIf', [0x4d, 0x4d, 0x00, 0x2a]),
            pngChunk('tIME', [0x07, 0xea, 0x0c, 0x0f]),
            idat,
            iend,
        ])
        const stripped = stripImageMetadataBytes(input, 'png')
        expect(stripped.changed).toBe(true)
        expect(stripped.bytes).toEqual(pngOf([ihdr, idat, iend]))
        expect(contains(stripped.bytes, 'eXIf')).toBe(false)
        expect(contains(stripped.bytes, 'phone')).toBe(false)
    })

    it('passes a clean PNG through unchanged', () => {
        const clean = pngOf([ihdr, idat, iend])
        const stripped = stripImageMetadataBytes(clean, 'png')
        expect(stripped.changed).toBe(false)
        expect(stripped.bytes).toBe(clean)
    })

    it('refuses a PNG cut short of its end marker when it carries metadata', () => {
        const complete = pngOf([ihdr, pngChunk('eXIf', [0x4d, 0x4d]), idat, iend])
        const truncated = complete.subarray(0, complete.byteLength - 6)
        expect(() => stripImageMetadataBytes(truncated, 'png')).toThrow()
    })

    it('passes a PNG cut short with no metadata chunk through', () => {
        const complete = pngOf([ihdr, idat, iend])
        const truncated = complete.subarray(0, complete.byteLength - 6)
        const stripped = stripImageMetadataBytes(truncated, 'png')
        expect(stripped.changed).toBe(false)
        expect(stripped.bytes).toBe(truncated)
    })

    it('refuses a chunk length that only reads negative as a signed integer', () => {
        // 0xfffffff4 is -12 in a signed int32, which puts `end` before `offset`
        // and leaves the walker on the same chunk forever. Read unsigned, the
        // chunk runs past the end of the file and the strip stops.
        const crafted = pngOf([
            [0xff, 0xff, 0xff, 0xf4, 0x7a, 0x7a, 0x7a, 0x7a],
            [1, 2, 3, 4, 5, 6, 7, 8],
        ])
        const stripped = stripImageMetadataBytes(crafted, 'png')
        expect(stripped.changed).toBe(false)
        expect(stripped.bytes).toBe(crafted)
    })
})

function webpChunk(fourcc: string, data: readonly number[]): number[] {
    const padded = data.length % 2 === 0 ? data : [...data, 0]
    return [
        ...[...fourcc].map(character => character.charCodeAt(0)),
        data.length & 0xff,
        (data.length >>> 8) & 0xff,
        (data.length >>> 16) & 0xff,
        (data.length >>> 24) & 0xff,
        ...padded,
    ]
}

function webpOf(chunks: readonly (readonly number[])[]): Uint8Array {
    const body = chunks.flat()
    const size = body.length + 4
    return new Uint8Array([
        0x52,
        0x49,
        0x46,
        0x46,
        size & 0xff,
        (size >>> 8) & 0xff,
        (size >>> 16) & 0xff,
        (size >>> 24) & 0xff,
        0x57,
        0x45,
        0x42,
        0x50,
        ...body,
    ])
}

describe('stripImageMetadataBytes on a WebP', () => {
    it('drops the EXIF and XMP chunks, clears their flags and fixes the size', () => {
        const input = webpOf([
            // VP8X with the ICC, alpha, EXIF and XMP flags set.
            webpChunk('VP8X', [0x20 | 0x10 | 0x08 | 0x04, 0, 0, 0, 0x07, 0, 0, 0x07, 0, 0]),
            webpChunk('EXIF', [0x4d, 0x4d, 0x00, 0x2a, 0x47, 0x50, 0x53]),
            webpChunk('XMP ', [0x3c, 0x78, 0x3a]),
            webpChunk('VP8 ', [1, 2, 3, 4]),
        ])
        const stripped = stripImageMetadataBytes(input, 'webp')
        expect(stripped.changed).toBe(true)
        expect(contains(stripped.bytes, 'EXIF')).toBe(false)
        expect(contains(stripped.bytes, 'XMP ')).toBe(false)
        const expected = webpOf([
            webpChunk('VP8X', [0x20 | 0x10, 0, 0, 0, 0x07, 0, 0, 0x07, 0, 0]),
            webpChunk('VP8 ', [1, 2, 3, 4]),
        ])
        expect(stripped.bytes).toEqual(expected)
        const riffSize =
            stripped.bytes[4]! |
            (stripped.bytes[5]! << 8) |
            (stripped.bytes[6]! << 16) |
            (stripped.bytes[7]! << 24)
        expect(riffSize).toBe(stripped.bytes.byteLength - 8)
    })

    it('passes a clean WebP through unchanged', () => {
        const clean = webpOf([webpChunk('VP8 ', [1, 2, 3, 4])])
        const stripped = stripImageMetadataBytes(clean, 'webp')
        expect(stripped.changed).toBe(false)
        expect(stripped.bytes).toBe(clean)
    })

    it('refuses a chunk size that only reads negative as a signed integer', () => {
        // 0xfffffff8 is -8 in a signed int32: `end` would equal `offset` and the
        // walker would never advance. Unsigned, the chunk overruns the file.
        const crafted = webpOf([
            [0x7a, 0x7a, 0x7a, 0x7a, 0xf8, 0xff, 0xff, 0xff],
            [1, 2, 3, 4],
        ])
        const stripped = stripImageMetadataBytes(crafted, 'webp')
        expect(stripped.changed).toBe(false)
        expect(stripped.bytes).toBe(crafted)
    })
})

describe('imageFormatFor', () => {
    it('reads the container from the declared type or the file name', () => {
        expect(imageFormatFor({ mimeType: 'image/jpeg' })).toBe('jpeg')
        expect(imageFormatFor({ mimeType: 'IMAGE/PNG' })).toBe('png')
        expect(imageFormatFor({ mimeType: 'image/webp' })).toBe('webp')
        expect(imageFormatFor({ mimeType: null, fileName: 'IMG_0001.JPG' })).toBe('jpeg')
        expect(imageFormatFor({ fileName: 'shot.jpeg' })).toBe('jpeg')
        expect(imageFormatFor({ fileName: 'shot.png' })).toBe('png')
        expect(imageFormatFor({ fileName: 'shot.webp' })).toBe('webp')
    })
    it('reports nothing for a container it cannot read', () => {
        expect(imageFormatFor({ mimeType: 'image/heic', fileName: 'IMG_0001.HEIC' })).toBeNull()
        expect(imageFormatFor({ mimeType: 'video/mp4', fileName: 'clip.mp4' })).toBeNull()
        expect(imageFormatFor({})).toBeNull()
        expect(isStrippableImage('gif')).toBe(false)
        expect(isStrippableImage('jpeg')).toBe(true)
    })
})

describe('base64 round trip', () => {
    it('survives every byte value and every tail length', () => {
        const all = new Uint8Array(256)
        for (let index = 0; index < 256; index += 1) all[index] = index
        for (const length of [0, 1, 2, 3, 4, 5, 255, 256]) {
            const slice = all.subarray(0, length)
            expect(base64ToBytes(bytesToBase64(slice))).toEqual(slice)
        }
    })
    it('matches the encoding a file system returns for a known payload', () => {
        expect(bytesToBase64(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('/9j/4A==')
        expect(base64ToBytes('/9j/4A==')).toEqual(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))
        expect(base64ToBytes('AP8K/w==')).toEqual(new Uint8Array([0x00, 0xff, 0x0a, 0xff]))
        expect(base64ToBytes('')).toEqual(new Uint8Array(0))
    })
})

describe('stripImageMetadataBytes coverage', () => {
    it('covers exactly the containers the pickers hand over', () => {
        const formats: StrippableImageFormat[] = ['jpeg', 'png', 'webp']
        for (const format of formats) expect(isStrippableImage(format)).toBe(true)
    })
})
