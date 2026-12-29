// cspell:words iccp
/**
 * Strip privacy metadata (EXIF and GPS in particular) from still images.
 *
 * Uploads can carry the photographer's location plus camera, software,
 * and description metadata. The stripper is lossless by default: it
 * removes only metadata segments or chunks and keeps the encoded pixels
 * byte-identical. When EXIF orientation asks for a correction other than
 * the upright one, the pixels must move, so the image is decoded and
 * re-encoded instead. Bun applies orientation to JPEG during decoding.
 * PNG and WebP need an explicit transform before encoding. A decode failure
 * on that path is fatal, never a metadata-only strip that would drop
 * the orientation tag without applying it. Malformed or truncated
 * input throws when metadata signatures are present; with none
 * present there is nothing to remove, so the bytes pass through
 * unchanged and the caller is told the parse bailed. JPEG data after
 * the primary EOI (Ultra HDR gain maps,
 * MPF secondary images, motion-photo appendages) is dropped rather
 * than walked, so no embedded stream can smuggle metadata past the
 * strip. The result is scanned for EXIF, XMP, and GPS IFD signatures
 * before it is returned; a hit throws. Animated images pass
 * `{ animated: true }`: re-encoding would drop frames, so only the
 * lossless chunk strip runs and any orientation tag goes with its
 * metadata chunk unapplied. GIF is the caller's concern. Videos are
 * never passed here.
 *
 * Decoding a large image takes substantial memory, so strips run one
 * at a time, like the preview pipeline.
 */

export interface StrippedImageBytes {
    readonly bytes: Uint8Array
    /** False when the input carried no metadata and needed no correction. */
    readonly changed: boolean
    /** Post-correction width when known, otherwise null (pixels untouched). */
    readonly width: number | null
    /** Post-correction height when known, otherwise null (pixels untouched). */
    readonly height: number | null
    /**
     * True when parsing bailed and the original bytes passed through
     * unchanged because they carry no metadata signatures. Callers
     * surface this as a processing failure without failing the upload:
     * there was provably nothing to remove.
     */
    readonly parseBailed: boolean
}

const metadataStripFormats: ReadonlySet<string> = new Set(['jpeg', 'png', 'webp'])

export function canStripImageMetadata(format: string): boolean {
    return metadataStripFormats.has(format.toLowerCase())
}

export interface StripImageMetadataOptions {
    /**
     * The image carries more than one frame. Re-encoding to apply an EXIF
     * orientation would drop every frame after the first, so an animated
     * image gets only the lossless chunk strip: metadata chunks go, frame
     * chunks stay byte-identical, and an orientation tag is dropped with
     * its chunk instead of applied.
     */
    readonly animated?: boolean
}

let stripQueue: Promise<void> = Promise.resolve()

export function stripImageMetadata(
    bytes: Uint8Array,
    format: string,
    options: StripImageMetadataOptions = {}
): Promise<StrippedImageBytes> {
    const run = stripQueue.then(
        () => stripImageMetadataNow(bytes, format, options),
        () => stripImageMetadataNow(bytes, format, options)
    )
    stripQueue = run.then(
        () => undefined,
        () => undefined
    )
    return run
}

async function stripImageMetadataNow(
    bytes: Uint8Array,
    format: string,
    options: StripImageMetadataOptions
): Promise<StrippedImageBytes> {
    const normalized = format.toLowerCase()
    if (!canStripImageMetadata(normalized)) {
        throw new Error(`Cannot strip metadata from image format "${format}"`)
    }

    try {
        const orientation = options.animated === true ? null : readOrientation(bytes, normalized)
        let result: StrippedImageBytes
        if (orientation !== null && orientation !== 1) {
            const cleanImage = await encodeCleanImage(bytes, normalized, orientation)
            result = {
                bytes: cleanImage.bytes,
                changed: !bytesEqual(cleanImage.bytes, bytes),
                width: cleanImage.width,
                height: cleanImage.height,
                parseBailed: false,
            }
        } else {
            const stripped = stripMetadataChunks(bytes, normalized)
            result =
                stripped === null
                    ? { bytes, changed: false, width: null, height: null, parseBailed: false }
                    : {
                          bytes: stripped.bytes,
                          changed: stripped.changed,
                          width: null,
                          height: null,
                          parseBailed: false,
                      }
        }
        assertMetadataRemoved(result.bytes)
        return result
    } catch (error) {
        // A parse or decode bail on a file with no metadata signatures
        // has nothing to remove: pass the bytes through unchanged
        // instead of failing the upload. When signatures are present
        // the metadata cannot be proven gone, so stay fail-closed.
        if (findMetadataSignature(bytes) !== null) throw error
        return { bytes, changed: false, width: null, height: null, parseBailed: true }
    }
}

async function encodeCleanImage(
    bytes: Uint8Array,
    format: string,
    orientation: number
): Promise<{ readonly bytes: Uint8Array; readonly width: number; readonly height: number }> {
    const image = new Bun.Image(bytes, { autoOrient: format === 'jpeg' })
    if (format !== 'jpeg') {
        // Bun rotates before mirroring. Orientations 5 and 7 reflect across a diagonal.
        if (orientation === 3) image.rotate(180)
        if (orientation >= 5 && orientation <= 7) image.rotate(90)
        if (orientation === 8) image.rotate(270)
        if (orientation === 2 || orientation === 5) image.flop()
        if (orientation === 4 || orientation === 7) image.flip()
    }
    const blob =
        format === 'jpeg'
            ? await image.jpeg({ quality: 95 }).blob()
            : format === 'png'
              ? await image.png().blob()
              : await image.webp({ quality: 95 }).blob()
    const encoded = carryIccProfile(bytes, new Uint8Array(await blob.arrayBuffer()), format)
    const metadata = await new Bun.Image(new Blob([new Uint8Array(encoded)])).metadata()
    return { bytes: encoded, width: metadata.width, height: metadata.height }
}

/**
 * Re-encoding drops color profiles along with the privacy metadata.
 * Carry the original ICC profile into the clean copy when the encoder
 * did not write one, so colors do not shift with the orientation fix.
 */
function carryIccProfile(original: Uint8Array, encoded: Uint8Array, format: string): Uint8Array {
    try {
        if (format === 'jpeg') return carryJpegIcc(original, encoded)
        if (format === 'png') return carryPngIcc(original, encoded)
        return carryWebpIcc(original, encoded)
    } catch {
        return encoded
    }
}

function carryJpegIcc(original: Uint8Array, encoded: Uint8Array): Uint8Array {
    if (encoded.byteLength < 2 || encoded[0] !== 0xff || encoded[1] !== 0xd8) return encoded
    const segments: Uint8Array[] = []
    let offset = 2
    while (offset + 4 <= original.byteLength && original[offset] === 0xff) {
        const marker = original[offset + 1]!
        if (marker === 0xda || marker === 0xd9) break
        const length = readUint16BE(original, offset + 2)
        const end = offset + 2 + length
        if (length < 2 || end > original.byteLength) break
        if (marker === 0xe2 && readAscii(original, offset + 4, 11) === 'ICC_PROFILE') {
            segments.push(original.subarray(offset, end))
        }
        offset = end
    }
    if (segments.length === 0) return encoded
    // Already carried by the encoder?
    for (let index = 2; index + 12 <= encoded.byteLength; index += 1) {
        if (encoded[index] === 0xff && encoded[index + 1] === 0xe2) return encoded
    }
    return concatBytes([encoded.subarray(0, 2), ...segments, encoded.subarray(2)])
}

function carryPngIcc(original: Uint8Array, encoded: Uint8Array): Uint8Array {
    if (!startsWith(original, pngSignature) || !startsWith(encoded, pngSignature)) return encoded
    const iccp = findPngChunk(original, 'iCCP')
    if (iccp === null) return encoded
    if (findPngChunk(encoded, 'iCCP') !== null) return encoded
    const ihdr = findPngChunk(encoded, 'IHDR')
    if (ihdr === null) return encoded
    const insertAt = ihdr.offset + ihdr.size + 4
    return concatBytes([
        encoded.subarray(0, insertAt),
        original.subarray(iccp.offset - 8, iccp.offset + iccp.size + 4),
        encoded.subarray(insertAt),
    ])
}

function carryWebpIcc(original: Uint8Array, encoded: Uint8Array): Uint8Array {
    const iccp = findWebpChunk(original, 'ICCP')
    if (iccp === null) return encoded
    if (findWebpChunk(encoded, 'ICCP') !== null) return encoded
    const vp8x = findWebpChunk(encoded, 'VP8X')
    if (vp8x === null) return encoded
    const chunk = new Uint8Array(8 + iccp.size + (iccp.size % 2))
    chunk.set(new TextEncoder().encode('ICCP'))
    new DataView(chunk.buffer).setUint32(4, iccp.size, true)
    chunk.set(original.subarray(iccp.offset, iccp.offset + iccp.size), 8)
    const updated = new Uint8Array(encoded)
    const flagsAt = vp8x.offset
    updated[flagsAt] = (updated[flagsAt] ?? 0) | 0x20
    const insertAt = vp8x.offset - 8 + 8 + vp8x.size + (vp8x.size % 2)
    return concatBytes([updated.subarray(0, insertAt), chunk, updated.subarray(insertAt)])
}

const metadataSignatures: ReadonlyArray<readonly number[]> = [
    // 'Exif\0\0'
    [0x45, 0x78, 0x69, 0x66, 0x00, 0x00],
    // TIFF GPS IFD entry header: tag 0x8825, type LONG, count 1 (both orders).
    [0x25, 0x88, 0x04, 0x00, 0x01, 0x00, 0x00, 0x00],
    [0x88, 0x25, 0x00, 0x04, 0x00, 0x00, 0x00, 0x01],
]

const xmpSignature = new TextEncoder().encode('http://ns.adobe.com/xap/1.0/')

/** Fail closed when a metadata signature survives the strip. */
function assertMetadataRemoved(bytes: Uint8Array): void {
    if (findMetadataSignature(bytes) !== null) {
        throw new Error('Image location metadata could not be removed')
    }
}

function findMetadataSignature(bytes: Uint8Array): string | null {
    for (const signature of metadataSignatures) {
        if (indexOfBytes(bytes, signature) >= 0) return 'exif'
    }
    if (indexOfBytes(bytes, xmpSignature) >= 0) return 'xmp'
    return null
}

function indexOfBytes(bytes: Uint8Array, needle: Uint8Array | readonly number[]): number {
    if (needle.length === 0 || needle.length > bytes.byteLength) return -1
    for (let index = 0; index + needle.length <= bytes.byteLength; index += 1) {
        let matched = true
        for (let part = 0; part < needle.length; part += 1) {
            if (bytes[index + part] !== needle[part]) {
                matched = false
                break
            }
        }
        if (matched) return index
    }
    return -1
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
    return (
        left.byteLength === right.byteLength && left.every((value, index) => value === right[index])
    )
}

/** EXIF orientation (1 to 8) carried by the image, or null when absent. */
function readOrientation(bytes: Uint8Array, format: string): number | null {
    try {
        if (format === 'jpeg') return readJpegOrientation(bytes)
        if (format === 'png') return readPngOrientation(bytes)
        if (format === 'webp') return readWebpOrientation(bytes)
        return null
    } catch {
        return null
    }
}

function readJpegOrientation(bytes: Uint8Array): number | null {
    if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
    let offset = 2
    while (offset + 4 <= bytes.byteLength) {
        if (bytes[offset] !== 0xff) return null
        let markerOffset = offset + 1
        while (bytes[markerOffset] === 0xff) markerOffset += 1
        const marker = bytes[markerOffset]!
        if (marker === 0xda || marker === 0xd9) return null
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
            offset = markerOffset + 1
            continue
        }
        const length = readUint16BE(bytes, markerOffset + 1)
        if (length < 2 || markerOffset + 1 + length > bytes.byteLength) return null
        const segmentStart = markerOffset + 3
        if (marker === 0xe1 && length >= 8 && readAscii(bytes, segmentStart, 6) === 'Exif\0\0') {
            return tiffOrientation(bytes.subarray(segmentStart + 6, markerOffset + 1 + length))
        }
        offset = markerOffset + 1 + length
    }
    return null
}

const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10] as const

function findPngChunk(
    bytes: Uint8Array,
    wanted: string
): { readonly offset: number; readonly size: number } | null {
    if (!startsWith(bytes, pngSignature)) return null
    let offset = 8
    while (offset + 12 <= bytes.byteLength) {
        const length = readUint32BE(bytes, offset)
        const type = readAscii(bytes, offset + 4, 4)
        const dataStart = offset + 8
        if (dataStart + length + 4 > bytes.byteLength) return null
        if (type === wanted) return { offset: dataStart, size: length }
        if (type === 'IEND') return null
        offset = dataStart + length + 4
    }
    return null
}

function readPngOrientation(bytes: Uint8Array): number | null {
    const chunk = findPngChunk(bytes, 'eXIf')
    if (chunk === null) return null
    return tiffOrientation(bytes.subarray(chunk.offset, chunk.offset + chunk.size))
}

function readWebpOrientation(bytes: Uint8Array): number | null {
    const chunk = findWebpChunk(bytes, 'EXIF')
    if (chunk === null) return null
    const data = bytes.subarray(chunk.offset, chunk.offset + chunk.size)
    return tiffOrientation(readAscii(data, 0, 6) === 'Exif\0\0' ? data.subarray(6) : data)
}

/** Orientation tag 0x0112 from TIFF IFD0, in either byte order. */
function tiffOrientation(tiff: Uint8Array): number | null {
    if (tiff.byteLength < 8) return null
    const littleEndian = tiff[0] === 0x49 && tiff[1] === 0x49
    const bigEndian = tiff[0] === 0x4d && tiff[1] === 0x4d
    if (!littleEndian && !bigEndian) return null
    const read16 = (offset: number) =>
        littleEndian ? readUint16LE(tiff, offset) : readUint16BE(tiff, offset)
    const read32 = (offset: number) =>
        littleEndian ? readUint32LE(tiff, offset) : readUint32BE(tiff, offset)
    if (read16(2) !== 42) return null
    const ifdOffset = read32(4)
    // The first IFD starts after the 8-byte TIFF header, and every entry it
    // claims has to fit: a directory offset is data from the file, not a
    // promise about the file.
    if (ifdOffset < 8 || ifdOffset + 2 > tiff.byteLength) return null
    const count = read16(ifdOffset)
    for (let index = 0; index < count; index += 1) {
        const entry = ifdOffset + 2 + index * 12
        if (entry + 12 > tiff.byteLength) return null
        if (read16(entry) !== 0x0112) continue
        const type = read16(entry + 2)
        const elements = read32(entry + 4)
        if (elements < 1) return null
        if (type === 3) return read16(entry + 8)
        if (type === 4) return read32(entry + 8)
        return null
    }
    return null
}

function malformed(format: string, detail: string): Error {
    return new Error(`Malformed ${format} image: ${detail}`)
}

/**
 * Lossless metadata removal. Returns null when nothing was removed.
 * Malformed input on a supported format throws, so a parse bail can
 * never finalize silently as clean.
 */
function stripMetadataChunks(
    bytes: Uint8Array,
    format: string
): { readonly bytes: Uint8Array; readonly changed: boolean } | null {
    if (format === 'jpeg') return stripJpegMetadata(bytes)
    if (format === 'png') return stripPngMetadata(bytes)
    return stripWebpMetadata(bytes)
}

/**
 * Drop APP1 (EXIF/XMP), APP13, and COM segments from the primary
 * codestream, walking entropy data with stuffing and restart markers
 * handled, and drop everything after the primary EOI. Truncated input
 * throws.
 */
function stripJpegMetadata(
    bytes: Uint8Array
): { readonly bytes: Uint8Array; readonly changed: boolean } | null {
    if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
        throw malformed('JPEG', 'missing start of image marker')
    }
    const kept: Uint8Array[] = [bytes.subarray(0, 2)]
    let removed = false
    let offset = 2
    let endOfImage = -1
    while (offset < bytes.byteLength) {
        if (bytes[offset] !== 0xff) throw malformed('JPEG', 'expected a marker')
        let markerOffset = offset + 1
        while (markerOffset < bytes.byteLength && bytes[markerOffset] === 0xff) markerOffset += 1
        if (markerOffset >= bytes.byteLength) throw malformed('JPEG', 'truncated marker')
        const marker = bytes[markerOffset]!
        if (marker === 0x00) throw malformed('JPEG', 'stuffed byte outside scan data')
        if (marker === 0xd9) {
            kept.push(bytes.subarray(offset, markerOffset + 1))
            endOfImage = markerOffset + 1
            break
        }
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
            kept.push(bytes.subarray(offset, markerOffset + 1))
            offset = markerOffset + 1
            continue
        }
        if (markerOffset + 3 > bytes.byteLength) throw malformed('JPEG', 'truncated segment')
        const length = readUint16BE(bytes, markerOffset + 1)
        const segmentEnd = markerOffset + 1 + length
        if (length < 2 || segmentEnd > bytes.byteLength) {
            throw malformed('JPEG', 'segment length out of bounds')
        }
        if (marker === 0xe1 || marker === 0xed || marker === 0xfe) {
            removed = true
        } else {
            kept.push(bytes.subarray(offset, segmentEnd))
        }
        offset = segmentEnd
        if (marker === 0xda) {
            // Entropy-coded data runs until the next real marker:
            // FF00 is a stuffed FF byte and FFD0-FFD7 are restarts.
            const entropyStart = offset
            let cursor = offset
            for (;;) {
                if (cursor >= bytes.byteLength) {
                    throw malformed('JPEG', 'truncated scan data')
                }
                if (bytes[cursor] !== 0xff) {
                    cursor += 1
                    continue
                }
                const next = bytes[cursor + 1]
                if (next === undefined) throw malformed('JPEG', 'truncated scan data')
                if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
                    cursor += 2
                    continue
                }
                kept.push(bytes.subarray(entropyStart, cursor))
                offset = cursor
                break
            }
        }
    }
    if (endOfImage < 0) throw malformed('JPEG', 'missing end of image marker')
    if (endOfImage < bytes.byteLength) removed = true
    return removed ? { bytes: concatBytes(kept), changed: true } : null
}

const pngMetadataChunks: ReadonlySet<string> = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf'])

function stripPngMetadata(
    bytes: Uint8Array
): { readonly bytes: Uint8Array; readonly changed: boolean } | null {
    if (!startsWith(bytes, pngSignature)) throw malformed('PNG', 'missing signature')
    const kept: Uint8Array[] = [bytes.subarray(0, 8)]
    let removed = false
    let offset = 8
    let sawEnd = false
    while (offset + 12 <= bytes.byteLength) {
        const length = readUint32BE(bytes, offset)
        const type = readAscii(bytes, offset + 4, 4)
        const chunkEnd = offset + 12 + length
        if (chunkEnd > bytes.byteLength) throw malformed('PNG', 'chunk length out of bounds')
        if (pngMetadataChunks.has(type)) {
            removed = true
        } else {
            kept.push(bytes.subarray(offset, chunkEnd))
        }
        offset = chunkEnd
        if (type === 'IEND') {
            sawEnd = true
            break
        }
    }
    if (!sawEnd) throw malformed('PNG', 'missing end chunk')
    return removed ? { bytes: concatBytes(kept), changed: true } : null
}

/** VP8X feature flags: EXIF is bit 0x08 and XMP is bit 0x04. */
const webpExifFlag = 0x08
const webpXmpFlag = 0x04

function stripWebpMetadata(
    bytes: Uint8Array
): { readonly bytes: Uint8Array; readonly changed: boolean } | null {
    if (bytes.byteLength < 16 || readAscii(bytes, 0, 4) !== 'RIFF') {
        throw malformed('WebP', 'missing RIFF header')
    }
    if (readAscii(bytes, 8, 4) !== 'WEBP') throw malformed('WebP', 'missing WEBP header')
    const kept: Uint8Array[] = []
    let removed = false
    let offset = 12
    while (offset + 8 <= bytes.byteLength) {
        const type = readAscii(bytes, offset, 4)
        const size = readUint32LE(bytes, offset + 4)
        const chunkEnd = offset + 8 + size + (size % 2)
        if (chunkEnd > bytes.byteLength) throw malformed('WebP', 'chunk length out of bounds')
        if (type === 'EXIF' || type === 'XMP ') {
            removed = true
        } else if (type === 'VP8X') {
            const chunk = new Uint8Array(bytes.subarray(offset, chunkEnd))
            if (size >= 1 && (chunk[8]! & (webpExifFlag | webpXmpFlag)) !== 0) {
                chunk[8] = chunk[8]! & ~(webpExifFlag | webpXmpFlag)
                removed = true
            }
            kept.push(chunk)
        } else {
            kept.push(bytes.subarray(offset, chunkEnd))
        }
        offset = chunkEnd
    }
    if (offset !== bytes.byteLength) throw malformed('WebP', 'trailing partial chunk')
    if (!removed) return null
    const body = concatBytes([new TextEncoder().encode('WEBP'), ...kept])
    const header = new Uint8Array(8)
    header.set(new TextEncoder().encode('RIFF'))
    new DataView(header.buffer).setUint32(4, body.byteLength, true)
    return { bytes: concatBytes([header, body]), changed: true }
}

function findWebpChunk(
    bytes: Uint8Array,
    wanted: string
): { readonly offset: number; readonly size: number } | null {
    if (bytes.byteLength < 16 || readAscii(bytes, 0, 4) !== 'RIFF') return null
    if (readAscii(bytes, 8, 4) !== 'WEBP') return null
    let offset = 12
    while (offset + 8 <= bytes.byteLength) {
        const type = readAscii(bytes, offset, 4)
        const size = readUint32LE(bytes, offset + 4)
        if (offset + 8 + size > bytes.byteLength) return null
        if (type === wanted) return { offset: offset + 8, size }
        offset += 8 + size + (size % 2)
    }
    return null
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
    return (
        bytes.byteLength >= prefix.length && prefix.every((value, index) => bytes[index] === value)
    )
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

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
    let out = ''
    for (let index = 0; index < length; index += 1) {
        out += String.fromCharCode(bytes[offset + index] ?? 0)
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
 * A chunk length is an unsigned 32-bit field. JavaScript's bitwise operators
 * produce a signed int32, so `0xfffffff4` would arrive as -12 and a walker that
 * advances by `offset + length` would stand still instead of rejecting the
 * chunk: one crafted header is enough to hang every strip queued behind it.
 */
function readUint32BE(bytes: Uint8Array, offset: number): number {
    return (
        (((bytes[offset] ?? 0) << 24) |
            ((bytes[offset + 1] ?? 0) << 16) |
            ((bytes[offset + 2] ?? 0) << 8) |
            (bytes[offset + 3] ?? 0)) >>>
        0
    )
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
    return (
        ((bytes[offset] ?? 0) |
            ((bytes[offset + 1] ?? 0) << 8) |
            ((bytes[offset + 2] ?? 0) << 16) |
            ((bytes[offset + 3] ?? 0) << 24)) >>>
        0
    )
}
