import { describe, expect, it } from 'bun:test'

import {
    comparablePastText,
    foldPastPage,
    pastMessageLeftOut,
    pastPageIsBefore,
    pastPostContent,
    pastPostVisibility,
    samePastPost,
    samePastPostWithinMs,
    type PastMessage,
} from './past-posts'
import { twoFieldProfile } from './past-posts-fixture'

const message = (id: string, change: Partial<PastMessage> = {}): PastMessage => ({
    externalId: id,
    externalUrl: `https://social.example/${id}`,
    title: null,
    text: `Message ${id}`,
    publishedAt: Number(id) * 1_000,
    visibility: 'public',
    repost: false,
    quote: false,
    replyTo: null,
    pictures: [],
    video: false,
    options: {},
    metrics: {},
    ...change,
})
const picture = { url: 'https://social.example/one.jpg', description: null }
const under = (externalId: string, own = true) => ({ replyTo: { externalId, own } })

describe('what is left out', () => {
    it('keeps what the author said, and nothing they only passed on', () => {
        expect(pastMessageLeftOut(message('1'))).toBeNull()
        expect(pastMessageLeftOut(message('1', { repost: true }))).toBe('repost')
        expect(pastMessageLeftOut(message('1', under('9', false)))).toBe('reply')
        expect(pastMessageLeftOut(message('1', { quote: true, text: ' ' }))).toBe('empty')
        expect(pastMessageLeftOut(message('1', { quote: true }))).toBeNull()
        expect(pastMessageLeftOut(message('1', { text: '', pictures: [picture] }))).toBeNull()
        expect(pastMessageLeftOut(message('1', { text: '' }))).toBe('empty')
    })

    it('never keeps a private message, whatever else it is', () => {
        expect(pastMessageLeftOut(message('1', { visibility: 'direct' }))).toBe('direct')
    })
})

describe('threads', () => {
    it('gathers the replies of the same author under the first message, across pages', () => {
        const one = foldPastPage([message('5'), message('4', under('3'))], [])
        expect(one.posts.map(post => post.first.externalId)).toEqual(['5'])
        expect(one.waiting.map(item => item.externalId)).toEqual(['4'])

        const two = foldPastPage([message('3', under('2')), message('2')], one.waiting)
        expect(two.posts).toHaveLength(1)
        expect(two.posts[0]!.first.externalId).toBe('2')
        expect(two.posts[0]!.replies.map(item => item.externalId)).toEqual(['3', '4'])
        expect(two.waiting).toEqual([])
    })

    it('leaves out what follows an answer to somebody else', () => {
        const { posts, waiting, leftOut } = foldPastPage(
            [message('4', under('3')), message('3', under('2')), message('2', under('9', false))],
            []
        )
        expect(posts).toEqual([])
        expect(waiting).toEqual([])
        expect(leftOut).toBe(3)
    })

    it('stops at a page that is entirely older than the range', () => {
        expect(pastPageIsBefore([message('3'), message('2')], 3_000)).toBe(false)
        expect(pastPageIsBefore([message('2'), message('1')], 3_000)).toBe(true)
        expect(pastPageIsBefore([message('1')], null)).toBe(false)
        expect(pastPageIsBefore([], 3_000)).toBe(false)
    })
})

describe('the same post on several networks', () => {
    const at = 1_700_000_000_000
    const post = (text: string, publishedAt = at) => ({
        comparable: comparablePastText(text),
        publishedAt,
    })
    const first = post('The new issue is out!\nhttps://example.com/a?b=1 #press #paper')

    it('sets aside addresses, tags at the end, spaces and case', () => {
        expect(samePastPost(first, post('the new  issue is OUT! https://example.com/a'))).toBe(true)
        expect(samePastPost(first, post('The new issue is out! #press'))).toBe(true)
        expect(
            comparablePastText('The new', 'issue is out!') ===
                comparablePastText('The new issue is out!')
        ).toBe(true)
    })

    it('never matches on resemblance, on a tag inside the text, or after two days', () => {
        expect(samePastPost(first, post('The new issue is out'))).toBe(false)
        expect(samePastPost(post('We love #paper today'), post('We love today'))).toBe(false)
        const later = post('The new issue is out!', at + samePastPostWithinMs)
        expect(samePastPost(first, later)).toBe(true)
        expect(samePastPost(first, { ...later, publishedAt: later.publishedAt + 1 })).toBe(false)
    })

    it('never joins two posts that say nothing but an address or tags', () => {
        const link = post('https://example.com/a #press')
        expect(samePastPost(link, link)).toBe(false)
    })
})

describe('what is kept', () => {
    const asset = (assetId: string, description: string | null = null) => ({ assetId, description })
    const keep = (replies: { text: string; media: ReturnType<typeof asset>[] }[] = []) =>
        pastPostContent({
            profile: twoFieldProfile,
            title: null,
            first: { text: 'One', media: [asset('a', 'A boat')] },
            replies,
            options: { visibility: 'private' },
        })

    it('writes the text, the pictures and the fields of the channel', () => {
        expect(keep().target).toEqual({
            text: 'One',
            media: [{ assetId: 'a', accessibilityText: 'A boat' }],
            visibility: 'private',
        })
        expect(keep().source.body?.text).toBe('One')
    })

    it('keeps the pictures of a silent reply with the message before it', () => {
        const { source, target } = keep([
            { text: 'Two', media: [] },
            { text: '', media: [asset('b')] },
        ])
        expect(target.thread).toEqual([{ text: 'Two', media: [{ assetId: 'b' }] }])
        expect(source.media.map(item => item.assetId)).toEqual(['a', 'b'])
        expect(source.body?.text).toBe('One\n\nTwo')
    })

    it('loses no words of a thread longer than a post can hold', () => {
        const many = Array.from({ length: 40 }, (_, at) => ({ text: `Part ${at}.`, media: [] }))
        const thread = keep(many).target.thread as { text: string }[]
        expect(thread).toHaveLength(24)
        expect(thread.at(-1)!.text).toContain('Part 39.')
    })

    it('is public only when its first message is', () => {
        const post = { first: message('1', { visibility: 'restricted' }), replies: [] }
        expect(pastPostVisibility(post)).toBe('restricted')
        expect(pastPostVisibility({ ...post, first: message('1') })).toBe('public')
    })
})
