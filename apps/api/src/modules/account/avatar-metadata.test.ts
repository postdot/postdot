import { describe, expect, it } from 'bun:test'

import { animatedPngWithText } from '../../image-metadata-fixture'
import { stripAvatarMetadata } from './avatar-metadata'

describe('stripAvatarMetadata', () => {
    it('refuses an animated image before stripping it', async () => {
        // The avatar store rejects animated images outright, so the helper
        // refuses them up front instead of stripping bytes nobody stores.
        expect(await stripAvatarMetadata(animatedPngWithText())).toBeNull()
    })
})
