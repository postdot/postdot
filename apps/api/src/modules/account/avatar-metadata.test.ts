import { describe, expect, it } from 'bun:test'

import { animatedPngWithText } from '../../image-metadata-fixture'
import { stripAvatarMetadata } from './avatar-metadata'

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

describe('stripAvatarMetadata', () => {
    it('removes metadata from an animated image without re-encoding it away', async () => {
        const stripped = await stripAvatarMetadata(animatedPngWithText())
        expect(stripped).not.toBeNull()
        if (stripped === null) return
        const types = pngChunkTypes(stripped)
        expect(types).toContain('acTL')
        expect(types).toContain('IDAT')
        expect(types).not.toContain('tEXt')
    })
})
