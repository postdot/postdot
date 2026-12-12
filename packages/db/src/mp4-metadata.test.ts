// cspell:words moov udta trak mdia minf stbl edts dinf stco ftyp mdat mvhd isom isomiso
import { describe, expect, it } from 'bun:test'

import { analyzeMp4Metadata, mp4MetadataStream, type Mp4MetadataAnalysis } from './mp4-metadata'

function box(type: string, ...parts: readonly Uint8Array[]): Uint8Array {
    const bodyLength = parts.reduce((sum, part) => sum + part.byteLength, 0)
    const out = new Uint8Array(8 + bodyLength)
    new DataView(out.buffer).setUint32(0, out.byteLength)
    out.set(new TextEncoder().encode(type), 4)
    let offset = 8
    for (const part of parts) {
        out.set(part, offset)
        offset += part.byteLength
    }
    return out
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
    const total = parts.reduce((sum, part) => sum + part.byteLength, 0)
    const out = new Uint8Array(total)
    let offset = 0
    for (const part of parts) {
        out.set(part, offset)
        offset += part.byteLength
    }
    return out
}

const payload = new TextEncoder().encode('FAKE-VIDEO-SAMPLE-DATA-0123456789')

function moovWithChunkOffset(chunkOffset: number, withUdta: boolean): Uint8Array {
    const stcoBody = new Uint8Array(12)
    const view = new DataView(stcoBody.buffer)
    view.setUint32(4, 1)
    view.setUint32(8, chunkOffset)
    const stbl = box('stbl', box('stco', stcoBody))
    const trak = box('trak', box('mdia', box('minf', stbl)))
    const mvhd = box('mvhd', new Uint8Array(8))
    const xyzPayload = new TextEncoder().encode('+48.85+002.35/')
    const xyzBox = new Uint8Array(8 + xyzPayload.byteLength)
    new DataView(xyzBox.buffer).setUint32(0, xyzBox.byteLength)
    xyzBox.set([0xa9, 0x78, 0x79, 0x7a], 4)
    xyzBox.set(xyzPayload, 8)
    const children = withUdta ? [mvhd, trak, box('udta', xyzBox)] : [mvhd, trak]
    return box('moov', ...children)
}

interface BuiltMp4 {
    readonly bytes: Uint8Array
    readonly chunkOffset: number
}

function buildMp4(options: {
    readonly moovFirst: boolean
    readonly withUdta: boolean
    readonly withTopMeta?: boolean
}): BuiltMp4 {
    const ftyp = box('ftyp', new TextEncoder().encode('isom\0\0\0\0isomiso2'))
    const metaTop =
        options.withTopMeta === true ? box('meta', new Uint8Array(4)) : new Uint8Array(0)
    if (options.moovFirst) {
        const draft = moovWithChunkOffset(0, options.withUdta)
        const chunkOffset = ftyp.byteLength + draft.byteLength + 8
        const moov = moovWithChunkOffset(chunkOffset, options.withUdta)
        return { bytes: concat([ftyp, moov, box('mdat', payload), metaTop]), chunkOffset }
    }
    const chunkOffset = ftyp.byteLength + 8
    const moov = moovWithChunkOffset(chunkOffset, options.withUdta)
    return { bytes: concat([ftyp, box('mdat', payload), moov, metaTop]), chunkOffset }
}

interface TestBox {
    readonly type: string
    readonly start: number
    readonly size: number
    readonly headerSize: number
}

function parseBoxes(bytes: Uint8Array, start: number, end: number): TestBox[] {
    const boxes: TestBox[] = []
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let offset = start
    while (offset < end) {
        const size = view.getUint32(offset)
        boxes.push({
            type: new TextDecoder().decode(bytes.subarray(offset + 4, offset + 8)),
            start: offset,
            size,
            headerSize: 8,
        })
        offset += size
    }
    return boxes
}

function moovTypes(bytes: Uint8Array): string[] {
    const top = parseBoxes(bytes, 0, bytes.byteLength)
    const moov = top.find(item => item.type === 'moov')
    if (moov === undefined) return top.map(item => item.type)
    const containers = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf', 'meta'])
    const types: string[] = []
    const walk = (start: number, end: number) => {
        for (const child of parseBoxes(bytes, start, end)) {
            types.push(child.type)
            if (containers.has(child.type)) {
                const bodyStart = child.start + child.headerSize + (child.type === 'meta' ? 4 : 0)
                walk(bodyStart, child.start + child.size)
            }
        }
    }
    walk(moov.start + moov.headerSize, moov.start + moov.size)
    return types
}

function stcoValue(bytes: Uint8Array): number {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const top = parseBoxes(bytes, 0, bytes.byteLength)
    const moov = top.find(item => item.type === 'moov')!
    const find = (start: number, end: number): number => {
        for (const child of parseBoxes(bytes, start, end)) {
            if (child.type === 'stco') return view.getUint32(child.start + 16)
            if (['trak', 'mdia', 'minf', 'stbl'].includes(child.type)) {
                const found = find(child.start + child.headerSize, child.start + child.size)
                if (found >= 0) return found
            }
        }
        return -1
    }
    return find(moov.start + moov.headerSize, moov.start + moov.size)
}

async function stripBytes(bytes: Uint8Array): Promise<{
    analysis: Mp4MetadataAnalysis
    output: Uint8Array
}> {
    const source = () => new Blob([bytes]).stream()
    const analysis = await analyzeMp4Metadata(source(), bytes.byteLength, 1_000_000)
    const output = new Uint8Array(
        await new Response(mp4MetadataStream(source(), analysis)).arrayBuffer()
    )
    return { analysis, output }
}

describe('mp4 metadata stripping', () => {
    it('removes udta before mdat and adjusts the chunk offset', async () => {
        const built = buildMp4({ moovFirst: true, withUdta: true })
        const { analysis, output } = await stripBytes(built.bytes)
        expect(analysis.changed).toBe(true)
        expect(analysis.finalSize).toBe(output.byteLength)
        expect(output.byteLength).toBeLessThan(built.bytes.byteLength)
        expect(moovTypes(output)).not.toContain('udta')
        const adjusted = stcoValue(output)
        expect(adjusted).toBeLessThan(built.chunkOffset)
        expect(output.subarray(adjusted, adjusted + payload.byteLength)).toEqual(payload)
    })

    it('removes udta after mdat without moving sample data', async () => {
        const built = buildMp4({ moovFirst: false, withUdta: true })
        const { analysis, output } = await stripBytes(built.bytes)
        expect(analysis.changed).toBe(true)
        expect(moovTypes(output)).not.toContain('udta')
        expect(stcoValue(output)).toBe(built.chunkOffset)
        expect(output.subarray(built.chunkOffset, built.chunkOffset + payload.byteLength)).toEqual(
            payload
        )
    })

    it('drops a top-level meta box', async () => {
        const built = buildMp4({ moovFirst: false, withUdta: false, withTopMeta: true })
        const { analysis, output } = await stripBytes(built.bytes)
        expect(analysis.changed).toBe(true)
        const top = parseBoxes(output, 0, output.byteLength).map(item => item.type)
        expect(top).not.toContain('meta')
        expect(output.byteLength).toBe(analysis.finalSize)
    })

    it('leaves a clean file unchanged', async () => {
        const built = buildMp4({ moovFirst: true, withUdta: false })
        const analysis = await analyzeMp4Metadata(
            new Blob([built.bytes]).stream(),
            built.bytes.byteLength,
            1_000_000
        )
        expect(analysis.changed).toBe(false)
        expect(analysis.finalSize).toBe(built.bytes.byteLength)
    })

    it('throws on truncated input', async () => {
        const built = buildMp4({ moovFirst: true, withUdta: true })
        const truncated = built.bytes.subarray(0, Math.floor(built.bytes.byteLength / 2))
        await expect(
            analyzeMp4Metadata(new Blob([truncated]).stream(), truncated.byteLength, 1_000_000)
        ).rejects.toThrow()
    })
})
