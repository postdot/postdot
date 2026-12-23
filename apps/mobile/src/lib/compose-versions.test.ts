import { describe, expect, test } from 'bun:test'

import {
    channelIsOver,
    channelRules,
    newChannelContent,
    readVersion,
    splitIntoThread,
    versionOf,
    versionsFor,
    withVersion,
    writeVersion,
    type ChannelRules,
} from './compose-versions'

const profile = {
    fieldBindings: [
        { id: 'text', semantic: 'primary_text', path: '/text' },
        {
            id: 'media',
            semantic: 'ordered_media',
            path: '/media',
            item: { assetIdPath: '/assetId' },
        },
    ],
    contentSchema: { properties: { text: {}, media: {}, thread: {} } },
    capabilities: { textFields: [{ bindingId: 'text', maxGraphemes: 20 }] },
}
const rules = channelRules(profile)

const network = (contractId: string, capability: Record<string, unknown>) =>
    channelRules({
        ...profile,
        execution: { kind: 'built_in', contractId },
        capabilities: { textFields: [{ bindingId: 'text', ...capability }] },
    })

describe('channel versions', () => {
    test('a text is too long when the network counts it so', () => {
        const link = `https://example.org/${'a'.repeat(300)}`
        const follows = { text: null, thread: [] }
        const x = network('x', { maxLength: 1_000_000, maxWeightedLength: 280 })
        expect(channelIsOver(link, follows, x)).toBe(false)
        expect(channelIsOver('字'.repeat(141), follows, x)).toBe(true)
        expect(
            channelIsOver('a'.repeat(501), follows, network('threads', { maxLength: 500 }))
        ).toBe(true)
    })

    test('a channel follows the post until something is its own', () => {
        const own = withVersion({}, 'x', { text: 'Short', thread: [] })
        expect(versionOf(own, 'x').text).toBe('Short')
        expect(versionOf(own, 'linkedin')).toEqual({ text: null, thread: [] })
        expect(withVersion(own, 'x', { text: null, thread: [] })).toEqual({})
        expect(versionsFor(own, ['linkedin'])).toEqual({})
    })

    test('a new post sends the messages in the shape of the channel', () => {
        const content = newChannelContent({
            profile,
            title: '',
            shared: 'For everyone',
            mediaAssetIds: ['asset'],
            version: { text: null, thread: ['Second', '  '] },
        })
        expect(content).toEqual({
            text: 'For everyone',
            media: [{ assetId: 'asset' }],
            thread: [{ text: 'Second' }],
        })
    })

    test('a text too long is over, and splits only where a thread is taken', () => {
        const long = 'One sentence here. Another one there.'
        const follows = { text: null, thread: [] }
        expect(channelIsOver(long, follows, rules)).toBe(true)
        const split = splitIntoThread(long, follows, rules)!
        expect([split.text, ...split.thread]).toEqual(['One sentence here.', 'Another one there.'])
        expect(channelIsOver(long, split, rules)).toBe(false)
        const plain: ChannelRules = { ...rules, takesThread: false }
        expect(splitIntoThread(long, follows, plain)).toBeNull()
        expect(splitIntoThread('Short', follows, rules)).toBeNull()
    })

    test('an existing channel gives back what it says, and keeps the rest when saved', () => {
        const content = {
            text: 'My own words',
            replySettings: 'everyone',
            thread: [{ text: 'Second', media: [{ assetId: 'a' }] }, { text: 'Third' }],
        }
        const version = readVersion(content, rules, 'The post')
        expect(version).toEqual({ text: 'My own words', thread: ['Second', 'Third'] })
        expect(readVersion({ text: 'The post' }, rules, 'The post').text).toBeNull()
        expect(
            writeVersion(content, rules, 'The post', { text: null, thread: ['Second'] })
        ).toEqual({
            text: 'The post',
            replySettings: 'everyone',
            thread: [{ text: 'Second', media: [{ assetId: 'a' }] }],
        })
    })
})
