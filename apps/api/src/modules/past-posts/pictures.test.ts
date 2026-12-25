import { describe, expect, it } from 'bun:test'

import { reducePastPicture } from './pictures'

describe('a copied picture', () => {
    it('is reduced to the size an import keeps, in its own format', async () => {
        const wide = new Uint8Array(
            await (
                await new Bun.Image(
                    Buffer.from(
                        'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP4z8Dwn4GB4T8ADgQC/zYF3KsAAAAASUVORK5CYII=',
                        'base64'
                    )
                )
                    .resize(3_000, 1_500, { fit: 'fill' })
                    .jpeg({ quality: 80 })
                    .blob()
            ).arrayBuffer()
        )
        const reduced = await reducePastPicture(wide, 'image/jpeg')
        const { format, height, width } = await new Bun.Image(reduced).metadata()
        expect({ format, height, width }).toEqual({ format: 'jpeg', height: 1_024, width: 2_048 })
        expect(await reducePastPicture(reduced, 'image/jpeg')).toBe(reduced)
    })
})
