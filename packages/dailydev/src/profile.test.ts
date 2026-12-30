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

    it('accepts a written post', () => {
        expect(
            dailydevChannelProfileValidationAdapter.validate(dailydevChannelProfile, {
                title: 'Release notes',
                content: '## Highlights\n\nShipped today.',
                media: [],
            })
        ).toEqual([])
    })

    it('puts the words of the post above a shared link, within their own limit', () => {
        const link = (content: string, media: readonly unknown[] = []) =>
            dailydevChannelProfileValidationAdapter
                .validate(dailydevChannelProfile, {
                    title: 'The title of the post',
                    url: 'https://example.com/post',
                    content,
                    media,
                })
                .map(issue => issue.code)
        expect(link('x'.repeat(DAILYDEV_MAX_COMMENTARY_LENGTH))).toEqual([])
        expect(link('x'.repeat(DAILYDEV_MAX_COMMENTARY_LENGTH + 1))).toEqual([
            'dailydev.link_text_too_long',
        ])
        expect(
            dailydevChannelProfileValidationAdapter.validate(dailydevChannelProfile, {
                title: '',
                content: '',
                url: 'https://example.com/post',
                media: [],
            })
        ).toEqual([])
        expect(link('Worth reading', [{ assetId: 'asset-1' }])).toEqual([
            'dailydev.link_field_conflict',
        ])
    })

    it('requires a title or a link', () => {
        expect(
            dailydevChannelProfileValidationAdapter
                .validate(dailydevChannelProfile, { media: [] })
                .map(issue => issue.code)
        ).toEqual(['dailydev.post_kind_required'])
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
                title: 'The title of the post',
                content: 'Short note',
                media: [],
            })
        ).toEqual({
            ok: true,
            post: { kind: 'link', url: 'https://example.com/link', commentary: 'Short note' },
        })

        expect(
            readDailydevPostContent({
                url: 'https://example.com/link',
                content: 'x'.repeat(DAILYDEV_MAX_COMMENTARY_LENGTH + 1),
                media: [],
            }).ok
        ).toBe(false)
    })
})
