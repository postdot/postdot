import { expect, test } from 'bun:test'

import { createManualChannelProfile } from '@postdot/core'

import * as m from '@/paraglide/messages.js'

import { ApiError } from './api'
import {
    type ChannelTextConstraint,
    channelTextConstraint,
    contentLimitMessage,
    contentRefusedMessage,
    findContentLimitBreach,
    isContentRefusal,
    strictestTextMeasure,
} from './composer-content-limits'
import { countComposerText, getComposerTextFields } from './composer-text-constraints'

function constraint(
    id: string,
    name: string,
    limits: { readonly body?: number; readonly headline?: number } = {}
): ChannelTextConstraint {
    const profile = createManualChannelProfile()
    return channelTextConstraint(
        { id, name },
        {
            ...profile,
            capabilities: {
                ...profile.capabilities,
                textFields: profile.capabilities.textFields.map(field => {
                    if (field.bindingId === 'body' && limits.body !== undefined)
                        return { ...field, maxLength: limits.body }
                    if (field.bindingId === 'headline' && limits.headline !== undefined)
                        return { ...field, maxLength: limits.headline }
                    return field
                }),
            },
        },
        []
    )
}

function sharedTargets(text: string, channelIds: readonly string[]) {
    return channelIds.map(channelId => ({
        targetId: `target-${channelId}`,
        channelId,
        content: '',
        customized: false,
    }))
}

test('counts the shared text against the narrowest channel that receives it', () => {
    const mastodon = constraint('mastodon', 'Mastodon', { body: 500 })
    const linkedin = constraint('linkedin', 'LinkedIn', { body: 3_000 })
    const text = 'a'.repeat(650)

    expect(
        strictestTextMeasure(countComposerText(text, mastodon.fields.body!), mastodon.fields.body!)
    ).toEqual({ count: 650, limit: 500 })
    expect(
        strictestTextMeasure(countComposerText(text, linkedin.fields.body!), linkedin.fields.body!)
    ).toEqual({ count: 650, limit: 3_000 })
    expect(
        findContentLimitBreach({
            postTitle: '',
            postContent: text,
            targets: sharedTargets(text, ['linkedin', 'mastodon']),
            constraints: new Map([
                [mastodon.channelId, mastodon],
                [linkedin.channelId, linkedin],
            ]),
        })
    ).toEqual({ channelName: 'Mastodon', field: 'body', count: 650, limit: 500 })
})

test('keeps a channel with its own version out of the shared text check', () => {
    const mastodon = constraint('mastodon', 'Mastodon', { body: 500 })
    expect(
        findContentLimitBreach({
            postTitle: '',
            postContent: 'a'.repeat(650),
            targets: [
                {
                    targetId: 'own',
                    channelId: 'mastodon',
                    content: 'Short note',
                    customized: true,
                },
            ],
            constraints: new Map([['mastodon', mastodon]]),
        })
    ).toBeNull()
})

test('checks a channel own version against that channel limit', () => {
    const mastodon = constraint('mastodon', 'Mastodon', { body: 500 })
    expect(
        findContentLimitBreach({
            postTitle: '',
            postContent: 'Short note',
            targets: [
                {
                    targetId: 'own',
                    channelId: 'mastodon',
                    content: 'b'.repeat(600),
                    customized: true,
                },
            ],
            constraints: new Map([['mastodon', mastodon]]),
        })
    ).toEqual({ channelName: 'Mastodon', field: 'body', count: 600, limit: 500 })
})

test('never blocks a submit whose channel rules are not loaded yet', () => {
    expect(
        findContentLimitBreach({
            postTitle: 'a'.repeat(400),
            postContent: 'a'.repeat(5_000),
            targets: sharedTargets('a'.repeat(5_000), ['mastodon']),
            constraints: new Map(),
        })
    ).toBeNull()
})

test('names the channel whose title limit the post title breaks', () => {
    const mastodon = constraint('mastodon', 'Mastodon', { body: 500, headline: 100 })
    expect(
        findContentLimitBreach({
            postTitle: 't'.repeat(140),
            postContent: 'Short note',
            targets: sharedTargets('Short note', ['mastodon']),
            constraints: new Map([['mastodon', mastodon]]),
        })
    ).toEqual({ channelName: 'Mastodon', field: 'headline', count: 140, limit: 100 })
})

test('says which channel refused the text and what its limit is', () => {
    const body = contentLimitMessage({ channelName: 'Mastodon', field: 'body', limit: 500 }, 'en')
    expect(body).toBe(m.composer_content_too_long_message({ channel: 'Mastodon', limit: '500' }))
    expect(body).not.toContain('invalid_content')
    expect(
        contentLimitMessage({ channelName: 'Mastodon', field: 'headline', limit: 100 }, 'en')
    ).toBe(m.composer_title_too_long_message({ channel: 'Mastodon', limit: '100' }))
})

test('answers a refused text with Studio words instead of the server sentence', () => {
    expect(
        isContentRefusal(
            new ApiError(
                400,
                'invalid_content',
                'Publication target content is invalid: must not have more than 500 characters'
            )
        )
    ).toBe(true)
    expect(isContentRefusal(new ApiError(409, 'write_conflict', 'Another edit landed'))).toBe(false)
    expect(isContentRefusal(new Error('Publication target content is invalid'))).toBe(false)

    expect(contentRefusedMessage()).toBe(m.composer_content_refused_message())
    expect(contentRefusedMessage()).not.toContain('invalid_content')
    expect(contentRefusedMessage()).not.toContain('Publication target content')
})

test('reads character limits from a channel profile rather than from a guess', () => {
    expect(getComposerTextFields(null).body).toBeNull()
    expect(constraint('mastodon', 'Mastodon', { body: 500 }).fields.body?.field.maxLength).toBe(500)
})

test('shared text and channel versions use the weighted X limit before scheduling', async () => {
    const { xChannelProfile } = await import('@postdot/x')
    const channel = channelTextConstraint({ id: 'updates', name: 'Updates' }, xChannelProfile, [])
    const body = channel.fields.body!
    const sample = '👩‍💻中文 مرحبا @team https://example.com/a-long-path-to-a-page'
    expect(strictestTextMeasure(countComposerText(sample, body), body)).toEqual({
        count: 42,
        limit: 280,
    })
    for (const customized of [true, false]) {
        const long = '中'.repeat(141)
        expect(
            findContentLimitBreach({
                postContent: customized ? 'Short' : long,
                postTitle: '',
                targets: [
                    {
                        targetId: 'v',
                        channelId: channel.channelId,
                        content: customized ? long : '',
                        customized,
                    },
                ],
                constraints: new Map([[channel.channelId, channel]]),
            })
        ).toEqual({ channelName: 'Updates', field: 'body', count: 282, limit: 280 })
    }
})
