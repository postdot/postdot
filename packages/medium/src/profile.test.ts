import { describe, expect, test } from 'bun:test'

import {
    MEDIUM_MAX_CONTENT_LENGTH,
    MEDIUM_MAX_TITLE_LENGTH,
    mediumChannelProfile,
    mediumChannelProfileValidationAdapter,
    readMediumBodyContent,
    readMediumPostOptionalContent,
    readMediumTitleContent,
} from './index'

describe('Medium channel profile', () => {
    test('binds title and Markdown body with Medium limits', () => {
        expect(mediumChannelProfile.id).toBe('medium')
        expect(mediumChannelProfile.execution).toEqual({
            kind: 'built_in',
            contractId: 'medium',
            revision: 'post-v1',
        })
        expect(mediumChannelProfile.fieldBindings).toContainEqual({
            id: 'title',
            semantic: 'headline',
            path: '/title',
        })
        expect(mediumChannelProfile.fieldBindings).toContainEqual({
            id: 'content_markdown',
            semantic: 'primary_text',
            path: '/content_markdown',
        })
        const contentSchema = mediumChannelProfile.contentSchema as {
            readonly properties: Readonly<Record<string, { maxLength?: number }>>
            readonly required: readonly string[]
        }
        expect(contentSchema.properties.title?.maxLength).toBe(MEDIUM_MAX_TITLE_LENGTH)
        expect(contentSchema.properties.content_markdown?.maxLength).toBe(MEDIUM_MAX_CONTENT_LENGTH)
        expect(contentSchema.required).toEqual(['title', 'content_markdown', 'media'])
    })

    test('validation flags blank title and body', () => {
        const issues = mediumChannelProfileValidationAdapter.validate(mediumChannelProfile, {
            title: '   ',
            content_markdown: '  ',
            media: [],
        })
        expect(issues.map(issue => issue.code)).toContain('medium.text_blank')
        expect(issues.map(issue => issue.path)).toEqual(
            expect.arrayContaining(['/title', '/content_markdown'])
        )
    })

    test('validation flags a bad canonical URL, publish status, and notify flag', () => {
        const issues = mediumChannelProfileValidationAdapter.validate(mediumChannelProfile, {
            title: 'A title',
            content_markdown: 'Body',
            canonical_url: 'http://127.0.0.1/steal',
            publish_status: 'hidden',
            notify_followers: 'yes',
            media: [],
        })
        const codes = issues.map(issue => issue.code)
        expect(codes).toContain('medium.canonical_url_invalid')
        expect(codes).toContain('medium.publish_status_invalid')
        expect(codes).toContain('medium.notify_followers_invalid')
    })

    test('validation flags invalid and duplicate tags', () => {
        const issues = mediumChannelProfileValidationAdapter.validate(mediumChannelProfile, {
            title: 'A title',
            content_markdown: 'Body',
            tags: ['', 'Tech', 'tech'],
            media: [],
        })
        const codes = issues.map(issue => issue.code)
        expect(codes).toContain('medium.tag_invalid')
        expect(codes).toContain('medium.tags_duplicate')
    })

    test('validation passes a complete valid post', () => {
        const issues = mediumChannelProfileValidationAdapter.validate(mediumChannelProfile, {
            title: 'A title',
            content_markdown: '# Body',
            tags: ['tech'],
            canonical_url: 'https://example.com/post',
            publish_status: 'draft',
            notify_followers: false,
            media: [],
        })
        expect(issues).toEqual([])
    })
})

describe('Medium content readers', () => {
    test('read title and body only when non-blank strings', () => {
        expect(readMediumTitleContent({ title: 'Hello' })).toBe('Hello')
        expect(readMediumTitleContent({ title: '  ' })).toBeNull()
        expect(readMediumBodyContent({ content_markdown: 'Body' })).toBe('Body')
        expect(readMediumBodyContent({ content_markdown: 42 })).toBeNull()
    })

    test('reads optional tags, canonical URL, status, and notify flag', () => {
        expect(
            readMediumPostOptionalContent({
                tags: ['tech'],
                canonical_url: 'https://example.com/post',
                publish_status: 'unlisted',
                notify_followers: true,
            })
        ).toEqual({
            ok: true,
            options: {
                tags: ['tech'],
                canonicalUrl: 'https://example.com/post',
                publishStatus: 'unlisted',
                notifyFollowers: true,
            },
        })
    })

    test('rejects malformed optional fields', () => {
        expect(readMediumPostOptionalContent({ tags: [1] })).toMatchObject({ ok: false })
        expect(
            readMediumPostOptionalContent({ canonical_url: 'ftp://example.com/x' })
        ).toMatchObject({ ok: false })
        expect(readMediumPostOptionalContent({ publish_status: 'hidden' })).toMatchObject({
            ok: false,
        })
        expect(readMediumPostOptionalContent({ notify_followers: 'yes' })).toMatchObject({
            ok: false,
        })
    })
})
