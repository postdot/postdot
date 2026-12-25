import { describe, expect, test } from 'bun:test'

import {
    emptyLinksPage,
    linksPageAccents,
    linksPageAppearances,
    linksPageLimits,
    type LinksPageAccent,
} from '@postdot/core'
import type { LinksPagePost } from '@postdot/db'

import { renderLinksPage, type LinksPageView } from './page'
import { contrast, linksPageTones } from './styles'

const now = Date.UTC(2026, 11, 25, 12)
const post = (over: Partial<LinksPagePost> = {}): LinksPagePost => ({
    postId: crypto.randomUUID(),
    publishedAt: now - 3_600_000,
    title: null,
    text: 'The summer issue is out',
    places: [{ network: 'mastodon', url: 'https://social.example/@field/1' }],
    picture: null,
    ...over,
})
const render = (over: Partial<LinksPageView> = {}) =>
    renderLinksPage({
        locale: 'en',
        projectName: 'Field notes',
        timeZone: 'UTC',
        content: emptyLinksPage,
        channels: [],
        posts: [],
        image: null,
        address: null,
        pictureUrl: () => '/picture',
        now,
        ...over,
    })

test('every appearance and accent keeps its text legible', () => {
    for (const appearance of linksPageAppearances)
        for (const accent of Object.keys(linksPageAccents) as LinksPageAccent[])
            for (const tones of linksPageTones(appearance, accent))
                for (const [ink, under] of [
                    [tones.ink, tones.ground],
                    [tones.ink, tones.row],
                    [tones.ink, tones.press],
                    [tones.soft, tones.ground],
                    [tones.onAccent, tones.accent],
                ] as const)
                    expect(contrast(ink, under)).toBeGreaterThanOrEqual(4.5)
})

describe('a card', () => {
    test('leads to the address the post names, and its mark to the post', () => {
        const html = render({ posts: [post({ text: 'Out now: https://field.example/summer' })] })
        expect(html).toContain('<a class="post" href="https://field.example/summer"')
        expect(html).toContain('<a class="mark" href="https://social.example/@field/1"')
    })

    test('leads to the post when it names none, without a second link to it', () => {
        const html = render({ posts: [post()] })
        expect(html.split('href="https://social.example/@field/1"')).toHaveLength(2)
    })

    test('has a name even when the post is a picture alone', () => {
        const picture = {
            assetId: 'a',
            representationId: 'b',
            alternativeText: null,
            width: 10,
            height: 10,
        }
        const html = render({ posts: [post({ text: '', picture })] })
        expect(html).toMatch(/<a class="post"[^>]* aria-label="[^"]+"/)
    })
})

test('the page runs the way its owner writes, whoever visits', () => {
    const arabic = { ...emptyLinksPage, title: 'دفتر المد', description: 'مجلة عن السواحل' }
    expect(render({ content: arabic })).toContain('<html lang="en" dir="rtl">')
    expect(render({ locale: 'ar' })).toContain('<html lang="ar" dir="ltr">')
})

test('the fullest page weighs less than 60 KB', () => {
    const networks = ['instagram', 'mastodon', 'youtube', 'x', 'bluesky', 'facebook']
    const html = render({
        content: {
            ...emptyLinksPage,
            title: 'T'.repeat(linksPageLimits.title),
            description: 'd'.repeat(linksPageLimits.description),
            channelIds: networks,
            links: Array.from({ length: linksPageLimits.links }, (_, index) => ({
                id: String(index),
                label: 'l'.repeat(linksPageLimits.label),
                url: `https://example.com/${'p'.repeat(120)}`,
                featured: index === 0,
            })),
        },
        channels: networks.map(network => ({
            id: network,
            name: network,
            network,
            profileUrl: `https://${network}.example/field`,
            problem: null,
        })),
        posts: Array.from({ length: 9 }, () =>
            post({
                text: 'word '.repeat(200),
                places: networks.map(network => ({ network, url: `https://${network}.example/1` })),
            })
        ),
    })
    expect(new TextEncoder().encode(html).byteLength).toBeLessThan(60_000)
})
