import { expect, it } from 'bun:test'

import { feedFailure, feedName, isFeedAddress } from './project-feeds'

it('calls a feed by its name, or by where it lives', () => {
    expect(feedName({ title: ' ', url: 'https://example.com/feed.xml?page=1' })).toBe(
        'example.com/feed.xml'
    )
    expect(feedName({ title: null, url: 'https://example.com/' })).toBe('example.com')
    expect(feedName({ title: 'News', url: 'https://example.com/' })).toBe('News')
})

it('takes only a public https address', () => {
    expect(isFeedAddress('https://example.com/feed.xml?a=1')).toBe(true)
    for (const refused of [
        'http://example.com/feed.xml',
        'https://me:secret@example.com/feed.xml',
        'https://example.com/feed.xml#top',
        'https://',
        'example.com',
    ])
        expect(isFeedAddress(refused), refused).toBe(false)
})

it('puts what a check met in words, and leaves what it does not know', () => {
    expect(feedFailure('redirect_not_followed: the feed answered 301')).toEqual([
        'feeds_error_redirect_message',
        { status: 301 },
    ])
    expect(feedFailure('http: the feed answered 404')).toEqual([
        'feeds_error_answered_message',
        { status: 404 },
    ])
    expect(feedFailure('not_a_feed')).toEqual(['feeds_error_not_feed_message'])
    expect(feedFailure('socket hang up')).toBeNull()
})
