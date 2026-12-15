// cspell:words fourcc, iccp, iptc, xmp

/**
 * Remove privacy metadata from a still image on the device, before its bytes
 * leave the phone.
 *
 * A photo picked from the library can carry the place it was taken: the EXIF
 * segment holds GPS coordinates, the camera body and serial, the software that
 * wrote the file, and often a thumbnail. The upload route stores the bytes it
 * receives unchanged, so this module is the only point that keeps that
 * metadata off the server and out of whatever a channel republishes.
 *
 * The strip is lossless: only metadata segments and chunks are dropped, the
 * encoded pixels stay byte-identical. EXIF orientation is the one tag worth
 * keeping, because dropping it rotates the picture for everyone who reads it
 * afterwards. When the file says the image needs a rotation, the output
 * carries a minimal EXIF block holding that single tag and nothing else.
 *
 * JPEG, PNG and WebP are covered, which is what the pickers hand over on both
 * platforms. Anything else (GIF, HEIC, video) needs a decoder this app does
 * not ship, so the caller passes those through unchanged.
 */

export type StrippableImageFormat = 'jpeg' | 'png' | 'webp'

export interface StrippedImageBytes {
    readonly bytes: Uint8Array
    /** False when the input carried no metadata and the bytes are unchanged. */
    readonly changed: boolean
}

export function isStrippableImage(format: string): format is StrippableImageFormat {
    return format === 'jpeg' || format === 'png' || format === 'webp'
}

/**
 * The container a picked file holds, from its declared type or its name. Null
 * means this module cannot read it, so the caller uploads it untouched.
 */
export function imageFormatFor(file: {
    readonly mimeType?: string | null
    readonly fileName?: string | null
}): StrippableImageFormat | null {
    const mimeType = file.mimeType?.toLowerCase() ?? ''
    if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') return 'jpeg'
    if (mimeType === 'image/png') return 'png'
    if (mimeType === 'image/webp') return 'webp'
    const name = file.fileName?.toLowerCase() ?? ''
    if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'jpeg'
    if (name.endsWith('.png')) return 'png'
    if (name.endsWith('.webp')) return 'webp'
    return null
}

/**
 * Strip metadata from one image. The bytes are copied rather than edited, so
 * the caller's buffer keeps its contents.
 *
 * Malformed input throws when it carries a metadata signature: there is
 * something to remove and no safe way to remove it. Without a signature there
 * is provably nothing to hide, so the bytes pass through and the caller
 * uploads them as they are.
 */
export function stripImageMetadataBytes(
    bytes: Uint8Array,
    format: StrippableImageFormat
): StrippedImageBytes {
    switch (format) {
        case 'jpeg':
            return stripJpeg(bytes)
        case 'png':
            return stripPng(bytes)
        case 'webp':
            return stripWebp(bytes)
    }
}

/** A friendly name for the error the composer shows when a strip is refused. */
export const UNSTRIPPABLE_METADATA_MESSAGE =
    'This image carries metadata that could not be removed. Pick another copy.'

const JPEG_SOI = 0xd8
const JPEG_SOS = 0xda
const JPEG_EOI = 0xd9
const JPEG_APP0 = 0xe0
const JPEG_APP1 = 0xe1
const JPEG_APP13 = 0xed
const JPEG_COM = 0xfe

const EXIF_PREFIX = 'Exif\u0000\u0000'
const XMP_PREFIX = 'http://ns.adobe.com/xap/1.0/\u0000'
/**
 * Extended XMP travels as its own APP1, carrying the bulk of a payload too
 * large for one segment. It holds the same description the standard block
 * does, so leaving it behind keeps everything the strip is meant to remove.
 */
const XMP_EXTENSION_PREFIX = 'http://ns.adobe.com/xmp/extension/\u0000'
const IPTC_PREFIX = 'Photoshop 3.0\u0000'

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const PNG_METADATA_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME'])

const WEBP_METADATA_CHUNKS = new Set(['EXIF', 'XMP '])
/** VP8X feature bits: EXIF is 0x08 and XMP is 0x04. */
const WEBP_FLAG_EXIF = 0x08
const WEBP_FLAG_XMP = 0x04

function stripJpeg(bytes: Uint8Array): StrippedImageBytes {
    if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== JPEG_SOI) {
        return unreadable(bytes, 'jpeg', false)
    }
    const head = [bytes.subarray(0, 2)]
    const segments: Uint8Array[] = []
    let offset = 2
    let orientation: number | null = null
    let changed = false
    let orientationWritten = false

    // A minimal EXIF block goes first, so the orientation lives where a reader
    // expects it. It sits after any JPEG APP0 so JFIF stays the first segment.
    // An upright image needs no tag, so it carries no EXIF at all.
    const writeOrientation = (marker: number) => {
        if (orientationWritten || orientation === null || orientation === 1) return
        if (marker === JPEG_APP0) return
        orientationWritten = true
        segments.push(jpegOrientationSegment(orientation))
    }
    const done = (): StrippedImageBytes =>
        changed || orientationWritten
            ? { bytes: concatBytes([...head, ...segments]), changed: true }
            : { bytes, changed: false }

    while (offset + 1 < bytes.byteLength) {
        if (bytes[offset] !== 0xff) return unreadable(bytes, 'jpeg', changed)
        let markerOffset = offset
        // Fill bytes (0xFF padding) belong to the marker run, not the payload.
        while (bytes[markerOffset + 1] === 0xff) markerOffset += 1
        const marker = bytes[markerOffset + 1] ?? 0
        offset = markerOffset

        if (marker === JPEG_SOI || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
            // Standalone markers carry no length field.
            writeOrientation(marker)
            segments.push(bytes.subarray(offset, offset + 2))
            offset += 2
            continue
        }
        if (marker === JPEG_SOS) {
            // Everything from the start of scan is entropy-coded data; copy it
            // whole so the compressed pixels stay identical.
            writeOrientation(marker)
            segments.push(bytes.subarray(offset))
            return done()
        }
        if (marker === JPEG_EOI) {
            writeOrientation(marker)
            segments.push(bytes.subarray(offset))
            return done()
        }
        if (offset + 4 > bytes.byteLength) return unreadable(bytes, 'jpeg', changed)
        const length = readUint16BE(bytes, offset + 2)
        const end = offset + 2 + length
        if (length < 2 || end > bytes.byteLength) return unreadable(bytes, 'jpeg', changed)

        const payloadStart = offset + 4
        if (marker === JPEG_APP1 && startsWithText(bytes, payloadStart, EXIF_PREFIX)) {
            orientation = readExifOrientation(bytes, payloadStart, end) ?? orientation
            changed = true
            offset = end
            continue
        }
        if (marker === JPEG_APP1 && startsWithText(bytes, payloadStart, XMP_PREFIX)) {
            changed = true
            offset = end
            continue
        }
        if (marker === JPEG_APP1 && startsWithText(bytes, payloadStart, XMP_EXTENSION_PREFIX)) {
            changed = true
            offset = end
            continue
        }
        if (marker === JPEG_APP13 && startsWithText(bytes, payloadStart, IPTC_PREFIX)) {
            changed = true
            offset = end
            continue
        }
        if (marker === JPEG_COM) {
            changed = true
            offset = end
            continue
        }
        writeOrientation(marker)
        segments.push(bytes.subarray(offset, end))
        offset = end
    }
    return unreadable(bytes, 'jpeg', changed || orientationWritten)
}

/**
 * Read EXIF orientation from one APP1 payload without trusting its lengths:
 * every offset is checked against the segment end first.
 */
function readExifOrientation(bytes: Uint8Array, payloadStart: number, end: number): number | null {
    const tiff = payloadStart + EXIF_PREFIX.length
    if (tiff + 8 > end) return null
    const littleEndian = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49
    if (!littleEndian && !(bytes[tiff] === 0x4d && bytes[tiff + 1] === 0x4d)) return null
    const read16 = littleEndian ? readUint16LE : readUint16BE
    const read32 = littleEndian ? readUint32LE : readUint32BE
    if (read16(bytes, tiff + 2) !== 42) return null
    const directory = tiff + read32(bytes, tiff + 4)
    // A directory pointer that lands before the TIFF header reads the Exif
    // prefix or the APP1 length as an entry count, so it is checked on both
    // sides and not only against the segment end.
    if (directory < tiff || directory + 2 > end) return null
    const count = read16(bytes, directory)
    for (let index = 0; index < count; index += 1) {
        const entry = directory + 2 + index * 12
        if (entry + 12 > end) return null
        if (read16(bytes, entry) !== 0x0112) continue
        const type = read16(bytes, entry + 2)
        const values = read32(bytes, entry + 4)
        if (type !== 3 || values < 1) return null
        const orientation = read16(bytes, entry + 8)
        return orientation >= 1 && orientation <= 8 ? orientation : null
    }
    return null
}

/**
 * One EXIF block holding the orientation tag and nothing else: a little-endian
 * TIFF header, one IFD0 entry, no thumbnail and no pointers to another IFD.
 */
function jpegOrientationSegment(orientation: number): Uint8Array {
    const payload = new Uint8Array([0xff, JPEG_APP1, 0x00, 0x22])
    const body = new Uint8Array(32)
    body.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0) // "Exif\0\0"
    body.set([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00], 6)
    body.set([0x01, 0x00], 14)
    body.set([0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00], 16)
    body.set([orientation, 0x00, 0x00, 0x00], 24)
    body.set([0x00, 0x00, 0x00, 0x00], 28)
    const out = new Uint8Array(payload.byteLength + body.byteLength)
    out.set(payload, 0)
    out.set(body, payload.byteLength)
    return out
}

function stripPng(bytes: Uint8Array): StrippedImageBytes {
    if (!startsWithBytes(bytes, PNG_SIGNATURE)) return unreadable(bytes, 'png', false)
    const parts = [bytes.subarray(0, PNG_SIGNATURE.length)]
    let offset = PNG_SIGNATURE.length
    let changed = false
    let ended = false
    while (offset + 8 <= bytes.byteLength) {
        const length = readUint32BE(bytes, offset)
        const end = offset + 12 + length
        if (end > bytes.byteLength) return unreadable(bytes, 'png', changed)
        const type = readText(bytes, offset + 4, 4)
        if (PNG_METADATA_CHUNKS.has(type)) {
            changed = true
            offset = end
            continue
        }
        parts.push(bytes.subarray(offset, end))
        offset = end
        if (type !== 'IEND') continue
        ended = true
        break
    }
    // A file with no IEND is truncated, so a stripped copy of it would be a
    // broken image where the original at least exists.
    if (!ended) return unreadable(bytes, 'png', changed)
    if (offset < bytes.byteLength) parts.push(bytes.subarray(offset))
    return changed ? { bytes: concatBytes(parts), changed } : { bytes, changed }
}

function stripWebp(bytes: Uint8Array): StrippedImageBytes {
    if (readText(bytes, 0, 4) !== 'RIFF' || readText(bytes, 8, 4) !== 'WEBP') {
        return unreadable(bytes, 'webp', false)
    }
    const parts: Uint8Array[] = []
    let offset = 12
    let changed = false
    while (offset + 8 <= bytes.byteLength) {
        const chunk = readText(bytes, offset, 4)
        const size = readUint32LE(bytes, offset + 4)
        const end = offset + 8 + size + (size % 2)
        if (end > bytes.byteLength) return unreadable(bytes, 'webp', changed)
        if (WEBP_METADATA_CHUNKS.has(chunk)) {
            changed = true
            offset = end
            continue
        }
        const data = bytes.subarray(offset, end)
        if (chunk === 'VP8X' && size >= 1 && (data[8]! & (WEBP_FLAG_EXIF | WEBP_FLAG_XMP)) !== 0) {
            const cleared = new Uint8Array(data)
            cleared[8] = data[8]! & ~(WEBP_FLAG_EXIF | WEBP_FLAG_XMP)
            parts.push(cleared)
            changed = true
            offset = end
            continue
        }
        parts.push(data)
        offset = end
    }
    if (!changed) return { bytes, changed }
    if (offset < bytes.byteLength) parts.push(bytes.subarray(offset))
    const body = concatBytes(parts)
    const out = new Uint8Array(12 + body.byteLength)
    out.set(bytes.subarray(0, 12), 0)
    out.set(body, 12)
    writeUint32LE(out, 4, out.byteLength - 8)
    return { bytes: out, changed }
}

/**
 * Structurally broken input. When a metadata signature is still in there, the
 * caller is told the bytes cannot be made safe; otherwise there is nothing to
 * remove and the file is uploaded as it is.
 */
function unreadable(
    bytes: Uint8Array,
    format: StrippableImageFormat,
    partiallyStripped: boolean
): StrippedImageBytes {
    if (partiallyStripped || hasMetadataSignature(bytes, format)) {
        throw new Error(UNSTRIPPABLE_METADATA_MESSAGE)
    }
    return { bytes, changed: false }
}

function hasMetadataSignature(bytes: Uint8Array, format: StrippableImageFormat): boolean {
    switch (format) {
        case 'jpeg':
            return (
                containsText(bytes, EXIF_PREFIX) ||
                containsText(bytes, XMP_PREFIX) ||
                containsText(bytes, XMP_EXTENSION_PREFIX) ||
                containsText(bytes, IPTC_PREFIX)
            )
        case 'png':
            return [...PNG_METADATA_CHUNKS].some(type => containsText(bytes, type))
        case 'webp':
            return [...WEBP_METADATA_CHUNKS].some(type => containsText(bytes, type))
    }
}

function startsWithText(bytes: Uint8Array, offset: number, text: string): boolean {
    if (offset + text.length > bytes.byteLength) return false
    for (let index = 0; index < text.length; index += 1) {
        if (bytes[offset + index] !== text.charCodeAt(index)) return false
    }
    return true
}

function startsWithBytes(bytes: Uint8Array, prefix: readonly number[]): boolean {
    return (
        bytes.byteLength >= prefix.length && prefix.every((value, index) => bytes[index] === value)
    )
}

function containsText(bytes: Uint8Array, text: string): boolean {
    const first = text.charCodeAt(0)
    const limit = bytes.byteLength - text.length
    for (let start = 0; start <= limit; start += 1) {
        if (bytes[start] !== first) continue
        if (startsWithText(bytes, start, text)) return true
    }
    return false
}

function readText(bytes: Uint8Array, offset: number, length: number): string {
    let out = ''
    for (let index = 0; index < length; index += 1) {
        out += String.fromCharCode(bytes[offset + index] ?? 0)
    }
    return out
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

function readUint16BE(bytes: Uint8Array, offset: number): number {
    return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0)
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
    return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8)
}

/**
 * The unsigned shift belongs outside the whole expression. `|` and `<<` work on
 * signed 32-bit integers, so a length with the top bit set would come back
 * negative: `end` would then land before `offset`, the walker would read the
 * same chunk forever, and one crafted chunk length would hang the app.
 */
function readUint32BE(bytes: Uint8Array, offset: number): number {
    const value =
        ((bytes[offset] ?? 0) << 24) |
        ((bytes[offset + 1] ?? 0) << 16) |
        ((bytes[offset + 2] ?? 0) << 8) |
        (bytes[offset + 3] ?? 0)
    return value >>> 0
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
    const value =
        (bytes[offset] ?? 0) |
        ((bytes[offset + 1] ?? 0) << 8) |
        ((bytes[offset + 2] ?? 0) << 16) |
        ((bytes[offset + 3] ?? 0) << 24)
    return value >>> 0
}

function writeUint32LE(bytes: Uint8Array, offset: number, value: number): void {
    bytes[offset] = value & 0xff
    bytes[offset + 1] = (value >> 8) & 0xff
    bytes[offset + 2] = (value >> 16) & 0xff
    bytes[offset + 3] = (value >> 24) & 0xff
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/**
 * Base64 for the file read/write round trip. The app does not rely on a
 * platform `atob`/`btoa`, which is missing on some Hermes builds.
 */
export function bytesToBase64(bytes: Uint8Array): string {
    const parts: string[] = []
    let index = 0
    for (; index + 2 < bytes.byteLength; index += 3) {
        const value = (bytes[index]! << 16) | (bytes[index + 1]! << 8) | bytes[index + 2]!
        parts.push(
            BASE64_ALPHABET[(value >> 18) & 63]! +
                BASE64_ALPHABET[(value >> 12) & 63]! +
                BASE64_ALPHABET[(value >> 6) & 63]! +
                BASE64_ALPHABET[value & 63]!
        )
    }
    const rest = bytes.byteLength - index
    if (rest === 1) {
        const value = bytes[index]! << 16
        parts.push(
            BASE64_ALPHABET[(value >> 18) & 63]! + BASE64_ALPHABET[(value >> 12) & 63]! + '=='
        )
    } else if (rest === 2) {
        const value = (bytes[index]! << 16) | (bytes[index + 1]! << 8)
        parts.push(
            BASE64_ALPHABET[(value >> 18) & 63]! +
                BASE64_ALPHABET[(value >> 12) & 63]! +
                BASE64_ALPHABET[(value >> 6) & 63]! +
                '='
        )
    }
    return parts.join('')
}

const BASE64_VALUES = (() => {
    const values = new Map<string, number>()
    for (let index = 0; index < BASE64_ALPHABET.length; index += 1) {
        values.set(BASE64_ALPHABET[index]!, index)
    }
    return values
})()

export function base64ToBytes(value: string): Uint8Array {
    const clean = value.replace(/=+$/, '')
    const out = new Uint8Array(Math.floor((clean.length * 3) / 4))
    let outIndex = 0
    let buffer = 0
    let bits = 0
    for (const character of clean) {
        const decoded = BASE64_VALUES.get(character)
        if (decoded === undefined) continue
        buffer = (buffer << 6) | decoded
        bits += 6
        if (bits < 8) continue
        bits -= 8
        out[outIndex] = (buffer >> bits) & 0xff
        outIndex += 1
    }
    return out.subarray(0, outIndex)
}
