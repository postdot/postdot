import { describe, expect, it } from 'bun:test'

import { crc32, createZipWriter, readZipEntries } from './zip'

async function writeArchive(
    entries: readonly { name: string; parts: readonly string[] }[]
): Promise<Uint8Array> {
    const chunks: Uint8Array[] = []
    const writer = createZipWriter(async chunk => {
        chunks.push(chunk)
    })
    for (const entry of entries) {
        const sink = await writer.begin(entry.name)
        for (const part of entry.parts) await sink.write(new TextEncoder().encode(part))
        await sink.close()
    }
    await writer.finish()
    return new Uint8Array(Buffer.concat(chunks))
}

describe('project archive zip codec', () => {
    it('round-trips stored entries with their names and bytes', async () => {
        const archive = await writeArchive([
            { name: 'manifest.json', parts: ['{"schemaVersion":1}'] },
            { name: 'collections/posts.json', parts: ['[', '{"id":"post-1"}', ']'] },
            { name: 'media/asset-1/file.txt', parts: ['hello'] },
            { name: 'empty.json', parts: [] },
        ])
        const entries = await readZipEntries([archive])
        expect(entries.map(entry => entry.name)).toEqual([
            'manifest.json',
            'collections/posts.json',
            'media/asset-1/file.txt',
            'empty.json',
        ])
        const decoder = new TextDecoder()
        expect(decoder.decode(entries[1]!.bytes)).toBe('[{"id":"post-1"}]')
        expect(decoder.decode(entries[2]!.bytes)).toBe('hello')
        expect(entries[3]!.bytes.byteLength).toBe(0)
    })

    it('refuses an archive that is not a zip file or that it cannot read whole', async () => {
        await expect(readZipEntries([new TextEncoder().encode('not a zip')])).rejects.toThrow()
        const archive = await writeArchive([{ name: 'big.bin', parts: ['0123456789'] }])
        await expect(readZipEntries([archive], { maxEntryBytes: 4 })).rejects.toThrow()
    })

    it('checksums the bytes it wrote', () => {
        // The CRC-32 of "123456789" is the value every implementation publishes.
        expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
    })
})
