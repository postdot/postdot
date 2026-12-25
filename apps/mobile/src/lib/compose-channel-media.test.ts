import { describe, expect, it } from 'bun:test'

import {
    hasOwnMedia,
    mediaShown,
    noChannelMedia,
    readChannelMedia,
    replaceChannelMediaKey,
    unusedMedia,
    withOwnMedia,
    withoutOwnMedia,
    withSharedMedia,
} from './compose-channel-media'

const pool = ['a', 'b', 'c'].map(key => ({ key }))
const keys = (items: readonly { readonly key: string }[]) => items.map(({ key }) => key).join('')

describe('the media of one channel', () => {
    it('follows the post until the channel has its own, and again afterwards', () => {
        expect(keys(mediaShown(pool, noChannelMedia, 'x'))).toBe('abc')
        const own = withOwnMedia(noChannelMedia, 'x', ['c', 'a'], ['a', 'b', 'c'])
        expect(keys(mediaShown(pool, own, 'x'))).toBe('ca')
        expect(keys(mediaShown(pool, own, 'y'))).toBe('abc')
        expect(keys(mediaShown(pool, own, null))).toBe('abc')
        expect(keys(mediaShown(pool, withoutOwnMedia(own, 'x'), 'x'))).toBe('abc')
    })

    it('keeps what a channel added away from the post and from the others', () => {
        const own = withOwnMedia(noChannelMedia, 'x', ['a', 'c'], ['a', 'b'])
        expect(keys(mediaShown(pool, own, 'x'))).toBe('ac')
        expect(keys(mediaShown(pool, own, null))).toBe('ab')
        expect(keys(mediaShown(pool, own, 'y'))).toBe('ab')
    })

    it('lets the post drop a picture that a channel keeps', () => {
        const own = withOwnMedia(noChannelMedia, 'x', ['a'], ['a', 'b', 'c'])
        const dropped = withSharedMedia(own, ['a', 'b', 'c'], ['c'])
        expect(keys(mediaShown(pool, dropped, null))).toBe('c')
        expect(keys(mediaShown(pool, dropped, 'x'))).toBe('a')
        expect(unusedMedia(dropped)).toEqual(['b'])
    })

    it('puts an edited picture everywhere the first one was', () => {
        const own = withOwnMedia(noChannelMedia, 'x', ['c', 'a'], ['a'])
        expect(replaceChannelMediaKey(own, 'c', 'd')).toEqual({
            own: { x: ['d', 'a'] },
            hidden: ['d'],
        })
    })
})

describe('a saved post', () => {
    const source = [{ assetId: '1', accessibilityText: 'one' }, { assetId: '2' }]
    const content = (...ids: string[]) => ({ media: ids.map(assetId => ({ assetId })) })

    it('tells the channels with their own media from those that follow', () => {
        const { state, more } = readChannelMedia(
            source,
            [
                { channelId: 'same', content: content('1', '2') },
                { channelId: 'turned', content: content('2', '1') },
                { channelId: 'other', content: content('9') },
                { channelId: 'none', content: content() },
                { channelId: 'words', content: { text: 'no media here' } },
                { channelId: 'unread', content: null },
            ],
            id => id
        )
        expect(state).toEqual({
            own: { turned: ['2', '1'], other: ['9'], none: [] },
            hidden: ['9'],
        })
        expect(more).toEqual([{ assetId: '9' }])
        expect(hasOwnMedia(content('1', '2'), source)).toBe(false)
    })
})
