import { expect, it } from 'bun:test'

import { createManualChannelProfile } from '@postdot/core'
import {
    channelProfileTemplates,
    editableProfile,
    editBuilderField,
    projectBuilderFields,
    setBuilderTitleMode,
    type ShippedChannelProfile,
} from '@postdot/core/channel-rules'

import {
    contentParts,
    offeredRules,
    partLines,
    partTitle,
    refusedLines,
    rulesChanges,
    rulesRefusal,
    touchedPosts,
    typedAmount,
    type Rules,
} from './channel-rules'
import { studioMessage, type StudioMessageKey, type StudioMessageParams } from './studio-messages'

const say = (key: StudioMessageKey, params: StudioMessageParams = {}) =>
    studioMessage('en', key, params, String)

const manual = createManualChannelProfile()
const shippedManual: ShippedChannelProfile = { id: manual.id, version: 1, profile: manual }
const state = (profile: ShippedChannelProfile['profile'], more = {}) => ({
    channel: { name: 'Press list' },
    active: { id: 'v1', profile },
    draft: null,
    ...more,
})
const changed = (rules: Rules, id: string, edit: Parameters<typeof editBuilderField>[2]): Rules => {
    const result = editBuilderField(rules, id, edit)
    if (!result.ok) throw new Error(result.reason)
    return result.profile
}

it('offers the shipped rules only to a channel that has others', () => {
    expect(offeredRules(state(manual), [shippedManual])).toBeNull()

    const shorter = {
        ...manual,
        ...changed(editableProfile(manual), 'body', { maximum: 500 }),
    } as ShippedChannelProfile['profile']
    expect(offeredRules(state(shorter), [shippedManual])).toEqual({
        rules: editableProfile(manual),
        newer: false,
    })
    // Rules saved and not applied yet come first.
    const waiting = { draft: { id: 'v2', revision: 1, profile: shorter } }
    expect(offeredRules(state(shorter, waiting), [shippedManual])).toBeNull()
})

it('offers the new rules of a platform to a copy of its older ones', () => {
    const platform = (revision: string): ShippedChannelProfile['profile'] => ({
        ...channelProfileTemplates[0]!.profile,
        id: 'linkedin',
        origin: 'built_in',
        execution: { kind: 'built_in', contractId: 'linkedin', revision },
    })
    const shipped = { id: 'linkedin', version: 5, profile: platform('v5') }
    const copy = (revision: string) =>
        state({ ...platform(revision), id: 'custom-linkedin', origin: 'custom' })

    expect(offeredRules(copy('v2'), [shipped])?.newer).toBe(true)
    expect(offeredRules(copy('v5'), [shipped])).toBeNull()
    expect(offeredRules(state(channelProfileTemplates[0]!.profile), [shipped])).toBeNull()
})

it('says in words what the new rules change', () => {
    const before = editableProfile(channelProfileTemplates[0]!.profile)
    const untitled = setBuilderTitleMode(
        changed(before, 'media', { families: ['image'], maxBytes: 2_500_000 }),
        'absent'
    )
    if (!untitled.ok) throw new Error(untitled.reason)
    const after = changed(untitled.profile, 'body', { maximum: 500 })

    expect(
        rulesChanges(before, after, say, String).map(({ part, rule, before: was, after: is }) => [
            part,
            rule,
            was,
            is,
        ])
    ).toEqual([
        ['Body', 'Maximum length', '1000000', '500'],
        ['Media', 'Permitted attachments', 'Images, Videos, Audio, Documents', 'Images'],
        ['Media', 'Size per file', 'No additional limit', '2.5 MB'],
        ['Title', 'Field available', 'Yes', 'No'],
    ])
    expect(rulesChanges(before, before, say, String)).toEqual([])
})

it('reads the limits of a part, and the name its rules give it', () => {
    const rules = changed(editableProfile(manual), 'media', { maximum: 0 })
    const media = projectBuilderFields(rules).find(({ id }) => id === 'media')!
    // Nothing more to say about files nobody can attach.
    expect(partLines(media, say, String)).toEqual([{ key: 'maximum', label: 'Up to', value: '0' }])

    const named = { contentSchema: { properties: { body: { title: 'Announcement' } } } }
    const body = { key: 'body', semantic: 'primary_text' }
    expect(partTitle(named, body, say)).toBe('Announcement')
    expect(
        partTitle({ contentSchema: { properties: { body: { title: 'Body' } } } }, body, say)
    ).toBe(partTitle({}, body, say))
})

it('names the parts a request can carry in the language of the app', () => {
    const french = (key: StudioMessageKey) => studioMessage('fr', key, {}, String)
    const parts = contentParts(editableProfile(channelProfileTemplates[0]!.profile), french)
    expect(parts.find(({ path }) => path === '/headline')?.label).toBe(french('builder_title'))
    expect(parts.find(({ path }) => path === '/body')?.label).toBe(french('editor_source_body'))
})

it('puts the posts to look at first, each once', () => {
    const issue = { issues: [] }
    expect(
        touchedPosts({
            hasReviewRequired: true,
            workingDrafts: [
                { id: 'one', kind: 'working_draft', state: 'compatible', ...issue },
                { id: 'two', kind: 'working_draft', state: 'compatible', ...issue },
            ],
            pendingTargets: [
                { id: 'two', kind: 'pending_target', state: 'review_required', ...issue },
            ],
        })
    ).toEqual([
        { publicationId: 'two', review: true, draft: 'compatible', target: 'review_required' },
        { publicationId: 'one', review: false, draft: 'compatible', target: null },
    ])
})

it('names what the server found wrong, and leaves other refusals alone', () => {
    const answer = {
        value: {
            error: {
                code: 'invalid_content',
                message: 'Channel profile definition is invalid',
                issues: [
                    { path: '/a', code: 'capability.range_invalid' },
                    { path: '/b', code: 'capability.range_invalid' },
                    { path: '', code: 'something.new' },
                ],
                issueCount: 5,
            },
        },
    }
    expect(refusedLines(rulesRefusal(400, answer)!, say)).toEqual([
        'The minimum must not exceed the maximum.',
        'Check the rules and try again.',
        '2 additional validation issues.',
    ])
    expect(rulesRefusal(409, answer)).toBeNull()
    expect(rulesRefusal(400, { value: { error: { code: 'invalid_input' } } })).toBeNull()
})

it('reads an amount as it is typed in the languages of the app', () => {
    expect(typedAmount('500', false)).toBe(500)
    expect(typedAmount('٥٠٠', false)).toBe(500)
    expect(typedAmount('۲٫۵', true)).toBe(2.5)
    expect(typedAmount('2,5', true)).toBe(2.5)
    expect(typedAmount('2,5', false)).toBeNull()
    for (const refused of ['', '.', '-3', '1e5', 'ten'])
        expect(typedAmount(refused, true)).toBeNull()
})
