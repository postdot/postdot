import { beforeEach, describe, expect, it } from 'bun:test'

import {
    buildInboxChannelMenu,
    DEFAULT_INBOX_FILTERS,
    hasInboxFilters,
    inboxChannelSummary,
    inboxServerParams,
    readInboxFilters,
    resetInboxFiltersStore,
    triageCategoryKey,
    triagePriorityKey,
    writeInboxFilters,
} from './inbox-filters'
import type { StudioMessageKey } from './studio-messages'

const words: Partial<Record<StudioMessageKey, string>> = {
    inbox_channel_filter: 'Channel',
    inbox_channel_all: 'All channels',
}
const say = (key: StudioMessageKey) => words[key] ?? key

describe('inboxServerParams and active filter detection', () => {
    it('omits unset parameters and trims search terms', () => {
        expect(inboxServerParams(DEFAULT_INBOX_FILTERS, '   ')).toEqual({})
        expect(
            inboxServerParams({ status: 'unreplied', channelId: 'ch-1' }, '  pricing  ')
        ).toEqual({
            status: 'unreplied',
            channelId: 'ch-1',
            q: 'pricing',
        })
    })

    it('detects active filters across status, channel and search', () => {
        expect(hasInboxFilters(DEFAULT_INBOX_FILTERS, '')).toBe(false)
        expect(hasInboxFilters({ status: 'unreplied', channelId: null }, '')).toBe(true)
        expect(hasInboxFilters({ status: 'all', channelId: 'ch-1' }, '')).toBe(true)
        expect(hasInboxFilters(DEFAULT_INBOX_FILTERS, 'hello')).toBe(true)
    })
})

describe('inboxChannelSummary and buildInboxChannelMenu', () => {
    it('names the selected channel or returns null when unfiltered', () => {
        const channels = [{ id: 'ch-1', name: 'Bluesky' }]
        expect(inboxChannelSummary(null, channels, say)).toBeNull()
        expect(inboxChannelSummary('ch-1', channels, say)).toBe('Bluesky')
    })

    it('hides the menu when a project has at most one channel and no active filter', () => {
        expect(
            buildInboxChannelMenu({
                channelId: null,
                channels: [{ id: 'ch-1', name: 'Bluesky' }],
                say,
                onChange: () => undefined,
            })
        ).toEqual([])
    })

    it('returns a flat list for few channels and folds into a submenu for many', () => {
        const picked: (string | null)[] = []
        const flat = buildInboxChannelMenu({
            channelId: null,
            channels: [
                { id: 'ch-1', name: 'Bluesky' },
                { id: 'ch-2', name: 'Mastodon' },
            ],
            say,
            onChange: next => {
                picked.push(next)
            },
        })
        expect(flat.length).toBe(1)
        expect(flat[0]!.every(item => item.items === undefined)).toBe(true)
        flat[0]!.find(item => item.id === 'channel:ch-2')?.onPress?.()
        expect(picked).toEqual(['ch-2'])

        const many = Array.from({ length: 14 }, (_, i) => ({
            id: `ch-${i}`,
            name: `Channel ${i}`,
        }))
        const folded = buildInboxChannelMenu({
            channelId: 'ch-3',
            channels: many,
            say,
            onChange: () => undefined,
        })
        expect(folded.length).toBe(1)
        expect(folded[0]!.length).toBe(1)
        expect(folded[0]![0]!.value).toBe('Channel 3')
        expect(folded[0]![0]!.items?.length).toBe(15)
    })
})

describe('inbox session state and triage keys', () => {
    beforeEach(() => resetInboxFiltersStore())

    it('keeps filters per project while open', () => {
        writeInboxFilters('p-1', { status: 'unreplied', channelId: 'ch-1', search: 'hi' })
        expect(readInboxFilters('p-1')).toEqual({
            status: 'unreplied',
            channelId: 'ch-1',
            search: 'hi',
        })
        expect(readInboxFilters('p-2')).toEqual(DEFAULT_INBOX_FILTERS)
    })

    it('maps triage categories and priorities to Studio message keys', () => {
        expect(triageCategoryKey('question')).toBe('inbox_assist_category_question_label')
        expect(triageCategoryKey('spam')).toBe('inbox_assist_category_spam_label')
        expect(triagePriorityKey('high')).toBe('inbox_assist_priority_high_label')
        expect(triagePriorityKey('low')).toBe('inbox_assist_priority_low_label')
    })
})
