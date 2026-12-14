import { describe, expect, test } from 'bun:test'

import {
    REDDIT_MAX_TEXT_LENGTH,
    REDDIT_MAX_TITLE_LENGTH,
    readRedditPostOptionalContent,
    readRedditTextContent,
    readRedditTitleContent,
    redditChannelProfile,
    redditChannelProfileValidationAdapter,
} from './index'

describe('Reddit channel profile', () => {
    test('binds the title headline and text primary field with Reddit limits', () => {
        expect(redditChannelProfile.id).toBe('reddit')
        expect(redditChannelProfile.execution).toEqual({
            kind: 'built_in',
            contractId: 'reddit',
            revision: 'post-v1',
        })
        expect(redditChannelProfile.fieldBindings).toContainEqual({
            id: 'title',
            semantic: 'headline',
            path: '/title',
        })
        expect(redditChannelProfile.fieldBindings).toContainEqual({
            id: 'text',
            semantic: 'primary_text',
            path: '/text',
        })
        const contentSchema = redditChannelProfile.contentSchema as {
            readonly properties: Readonly<Record<string, { maxLength?: number }>>
            readonly required: readonly string[]
        }
        const schema = contentSchema.properties
        expect(schema.title?.maxLength).toBe(REDDIT_MAX_TITLE_LENGTH)
        expect(schema.text?.maxLength).toBe(REDDIT_MAX_TEXT_LENGTH)
        expect(contentSchema.required).toEqual(['title', 'media'])
    })

    test('validation flags a blank title', () => {
        const issues = redditChannelProfileValidationAdapter.validate(redditChannelProfile, {
            title: '   ',
            text: 'Body',
            media: [],
        })
        expect(issues.map(issue => issue.code)).toContain('reddit.text_blank')
        expect(issues.map(issue => issue.path)).toContain('/title')
    })

    test('validation requires text for a self post but not for a link post', () => {
        const selfIssues = redditChannelProfileValidationAdapter.validate(redditChannelProfile, {
            title: 'A title',
            media: [],
        })
        expect(selfIssues.map(issue => issue.path)).toContain('/text')

        const linkIssues = redditChannelProfileValidationAdapter.validate(redditChannelProfile, {
            title: 'A title',
            url: 'https://example.com/story',
            media: [],
        })
        expect(linkIssues).toEqual([])
    })

    test('validation flags an invalid link URL, flair ID, and non-boolean flags', () => {
        const issues = redditChannelProfileValidationAdapter.validate(redditChannelProfile, {
            title: 'A title',
            url: 'not a url',
            flairId: 'has space',
            nsfw: 'yes',
            spoiler: 1,
            media: [],
        })
        const codes = issues.map(issue => issue.code)
        expect(codes).toContain('reddit.url_invalid')
        expect(codes).toContain('reddit.flair_id_invalid')
        expect(codes).toContain('reddit.nsfw_invalid')
        expect(codes).toContain('reddit.spoiler_invalid')
    })

    test('validation emits a too-long code for an overlong body instead of the blank code', () => {
        const issues = redditChannelProfileValidationAdapter.validate(redditChannelProfile, {
            title: 'A title',
            text: 'x'.repeat(REDDIT_MAX_TEXT_LENGTH + 1),
            media: [],
        })
        const codes = issues.map(issue => issue.code)
        expect(codes).toContain('reddit.text_too_long')
        expect(codes).not.toContain('reddit.text_blank')
    })

    test('validation ignores profiles for other contracts', () => {
        const other = {
            ...redditChannelProfile,
            execution: { kind: 'built_in' as const, contractId: 'slack', revision: 'message-v1' },
        }
        expect(
            redditChannelProfileValidationAdapter.validate(other, { title: ' ', media: [] })
        ).toEqual([])
    })
})

describe('Reddit content readers', () => {
    test('reads non-blank title and text', () => {
        expect(readRedditTitleContent({ title: 'A title' })).toBe('A title')
        expect(readRedditTitleContent({ title: ' ' })).toBeNull()
        expect(readRedditTextContent({ text: 'Body' })).toBe('Body')
        expect(readRedditTextContent({ text: '' })).toBeNull()
        expect(readRedditTextContent({})).toBeNull()
    })

    test('reads optional self post content', () => {
        expect(readRedditPostOptionalContent({ text: 'Body' })).toEqual({
            ok: true,
            options: { text: 'Body' },
        })
    })

    test('reads optional link post content with flags', () => {
        expect(
            readRedditPostOptionalContent({
                url: 'https://example.com/story',
                flairId: 't5_flair1',
                nsfw: true,
                spoiler: false,
            })
        ).toEqual({
            ok: true,
            options: {
                url: 'https://example.com/story',
                flairId: 't5_flair1',
                nsfw: true,
                spoiler: false,
            },
        })
    })

    test('rejects content with neither text nor a usable URL', () => {
        expect(readRedditPostOptionalContent({})).toMatchObject({ ok: false })
        expect(readRedditPostOptionalContent({ text: '   ' })).toMatchObject({ ok: false })
        expect(readRedditPostOptionalContent({ url: 'ftp://example.com/x' })).toMatchObject({
            ok: false,
        })
        expect(readRedditPostOptionalContent({ text: 42 })).toMatchObject({ ok: false })
    })
})
