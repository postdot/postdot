import { describe, expect, it } from 'bun:test'

import { channelMonogram } from './channel-monogram'
import {
    postdotMarkHeadPath,
    postdotMarkPaths,
    postdotMarkTailPath,
    postdotMarkViewBox,
} from './postdot-mark'

describe('PostdotLogo mark', () => {
    it('uses the official 128 square viewBox', () => {
        expect(postdotMarkViewBox).toBe('0 0 128 128')
    })

    it('draws the exact official tail and head paths from packages/ui', () => {
        expect(postdotMarkTailPath).toBe('M18 76H61.5L30.2 109.2C25.4 113.8 18 110.4 18 103.8V76Z')
        expect(postdotMarkHeadPath.startsWith('M48.5 18H79.5A30.5 30.5')).toBe(true)
        expect(postdotMarkHeadPath).toContain('A30.5 30.5 0 0 1 79.5 79H31')
        // Both eyes are punched into the head path.
        expect(postdotMarkHeadPath).toContain('ZM54 38.5')
        expect(postdotMarkHeadPath).toContain('ZM78 38.5')
        expect(postdotMarkPaths).toEqual([postdotMarkTailPath, postdotMarkHeadPath])
    })
})

describe('channelMonogram', () => {
    it('takes the initials of the first two name segments, without the @', () => {
        expect(channelMonogram('Northwind Studio')).toBe('NS')
        expect(channelMonogram('@northwind.builds')).toBe('NB')
        expect(channelMonogram('@northwind.studio')).toBe('NS')
        expect(channelMonogram('@northwindstudio')).toBe('N')
        expect(channelMonogram('Blog')).toBe('B')
    })

    it('falls back for blank names', () => {
        expect(channelMonogram('')).toBe('?')
        expect(channelMonogram('   ')).toBe('?')
    })
})
