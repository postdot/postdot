import { describe, expect, it } from 'bun:test'

import {
    DAILYDEV_MAX_BODY_LENGTH,
    DAILYDEV_MAX_COMMENTARY_LENGTH,
    DAILYDEV_MAX_TITLE_LENGTH,
} from './contract'
import {
    dailydevChannelProfile,
    dailydevChannelProfileValidationAdapter,
    normalizeDailydevHttpUrl,
    readDailydevPostContent,
} from './profile'

describe('daily.dev channel profile', () => {
    it('declares written and link post fields with daily.dev limits', () => {
        expect(dailydevChannelProfile.execution).toEqual({
            kind: 'built_in',
            contractId: 'dailydev',
            revision: 'post-v1',
        })
        expect(dailydevChannelProfile.capabilities.textFields).toEqual([
            {
                bindingId: 'title',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: DAILYDEV_MAX_TITLE_LENGTH,
            },
            {
                bindingId: 'content',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: DAILYDEV_MAX_BODY_LENGTH,
            },
        ])
    })

    it('accepts a written post and rejects link commentary on it', () => {
        expect(
            dailydevChannelProfileValidationAdapter.validate(dailydevChannelProfile, {
                title: 'Release notes',
                content: '## Highlights\n\nShipped today.',
                media: [],
            })
        ).toEqual([])

        const conflict = dailydevChannelProfileValidationAdapter.validate(dailydevChannelProfile, {
            title: 'Release notes',
            commentary: 'Look at this',
            media: [],
        })
        expect(conflict.map(issue => issue.code)).toEqual(['dailydev.written_field_conflict'])
    })

    it('accepts a shared link and rejects body content or media on it', () => {
        expect(
            dailydevChannelProfileValidationAdapter.validate(dailydevChannelProfile, {
                url: 'https://example.com/post',
                commentary: 'Worth reading',
                media: [],
            })
        ).toEqual([])

        const conflict = dailydevChannelProfileValidationAdapter.validate(dailydevChannelProfile, {
            url: 'https://example.com/post',
            content: 'Body text',
            media: [{ assetId: 'asset-1' }],
        })
        expect(conflict.map(issue => issue.code)).toEqual([
            'dailydev.link_field_conflict',
            'dailydev.link_field_conflict',
        ])
    })

    it('requires exactly one of title or url', () => {
        expect(
            dailydevChannelProfileValidationAdapter
                .validate(dailydevChannelProfile, { media: [] })
                .map(issue => issue.code)
        ).toEqual(['dailydev.post_kind_required'])

        expect(
            dailydevChannelProfileValidationAdapter
                .validate(dailydevChannelProfile, {
                    title: 'Both',
                    url: 'https://example.com/post',
                    media: [],
                })
                .map(issue => issue.code)
        ).toEqual(['dailydev.post_kind_conflict'])
    })

    it('rejects invalid URLs and embedded credentials', () => {
        expect(normalizeDailydevHttpUrl('https://example.com/article')).toBe(
            'https://example.com/article'
        )
        expect(normalizeDailydevHttpUrl('ftp://example.com/file')).toBeNull()
        expect(normalizeDailydevHttpUrl('https://user:pass@example.com/post')).toBeNull()
    })

    it('reads validated written and link post content', () => {
        expect(
            readDailydevPostContent({
                title: 'Hello',
                content: 'World',
                media: [],
            })
        ).toEqual({ ok: true, post: { kind: 'written', title: 'Hello', content: 'World' } })

        expect(
            readDailydevPostContent({
                url: 'https://example.com/link',
                commentary: 'Short note',
                media: [],
            })
        ).toEqual({
            ok: true,
            post: { kind: 'link', url: 'https://example.com/link', commentary: 'Short note' },
        })

        expect(
            readDailydevPostContent({
                url: 'https://example.com/link',
                commentary: 'x'.repeat(DAILYDEV_MAX_COMMENTARY_LENGTH + 1),
                media: [],
            }).ok
        ).toBe(false)
    })
})
