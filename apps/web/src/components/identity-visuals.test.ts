import { describe, expect, it } from 'bun:test'

import { channelIcons } from '@/providers/identity-logos'

import { channelHasBrandIcon } from './identity-visuals'

describe('channel identity visuals', () => {
    it('uses a local brand icon for every built-in provider', () => {
        expect(channelHasBrandIcon('bluesky')).toBe(true)
        expect(channelHasBrandIcon('dailydev')).toBe(true)
        expect(channelHasBrandIcon('devto')).toBe(true)
        expect(channelHasBrandIcon('discord')).toBe(true)
        expect(channelHasBrandIcon('discourse')).toBe(true)
        expect(channelHasBrandIcon('instagram')).toBe(true)
        expect(channelHasBrandIcon('youtube')).toBe(true)
        expect(channelHasBrandIcon('linkedin')).toBe(true)
        expect(channelHasBrandIcon('mastodon')).toBe(true)
        expect(channelHasBrandIcon('matrix')).toBe(true)
        expect(channelHasBrandIcon('micropub')).toBe(true)
        expect(channelHasBrandIcon('x')).toBe(true)
    })

    it('keeps custom profiles on the generated identity path', () => {
        expect(channelHasBrandIcon('custom-profile')).toBe(false)
    })

    // P7: a mark's tile is white in both themes, so a mark that inherits the page's ink turns
    // white on white in the dark theme — how Misskey, Pixelfed, Threads, Lemmy and Nostr went
    // blank. Every mark brings its own paint instead.
    it('paints every mark itself, so none empties out on its white tile', () => {
        for (const [profileId, icon] of Object.entries(channelIcons)) {
            expect({ profileId, currentColor: icon.body.includes('currentColor') }).toEqual({
                profileId,
                currentColor: false,
            })
        }
    })
})
