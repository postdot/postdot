import { describe, expect, it } from 'bun:test'

import type { Channel, Notification, PublisherConnection } from '@postdot/client'

import {
    analyticsBlockCounters,
    channelBlockRows,
    metricLabel,
    notificationBlockRows,
    parseAssistantBlocks,
    publicationBlockSort,
} from './assistant-blocks'

const choices = {
    kind: 'choices' as const,
    question: 'Publish now or schedule?',
    options: ['Publish now', 'Schedule it'],
}

const preview = {
    kind: 'post-preview' as const,
    projectId: 'project-a',
    publicationId: 'pub-1',
    postId: 'post-1',
}

describe('parseAssistantBlocks', () => {
    it('keeps validated blocks of the known kinds', () => {
        expect(parseAssistantBlocks([choices, preview])).toEqual([choices, preview])
    })

    it('drops unknown kinds and malformed entries, keeping the rest', () => {
        expect(
            parseAssistantBlocks([{ kind: 'channel-list', projectId: 'project-a' }, null, choices])
        ).toEqual([choices])
        expect(parseAssistantBlocks([{ kind: 'choices', question: 'Q?' }])).toEqual([])
    })

    it('non-array payloads have no blocks', () => {
        expect(parseAssistantBlocks(undefined)).toEqual([])
        expect(parseAssistantBlocks({ kind: 'choices' })).toEqual([])
        expect(parseAssistantBlocks('choices')).toEqual([])
    })
})

describe('publicationBlockSort', () => {
    it('mirrors the Studio fetch order per state', () => {
        expect(publicationBlockSort('draft')).toBe('updated_desc')
        expect(publicationBlockSort('published')).toBe('scheduled_desc')
        expect(publicationBlockSort('scheduled')).toBe('queue')
        expect(publicationBlockSort(undefined)).toBe('queue')
    })
})

describe('metricLabel', () => {
    it('spaces camelCase metric keys into words', () => {
        expect(metricLabel('likeCount')).toBe('Like count')
        expect(metricLabel('replies')).toBe('Replies')
        expect(metricLabel('impressionCount')).toBe('Impression count')
    })
})

function channel(id: string, overrides: Partial<Channel> = {}): Channel {
    return {
        id,
        projectId: 'project-a',
        name: id,
        profileId: 'bluesky',
        profileVersionId: 'bluesky-v1',
        state: 'active',
        archivedAt: null,
        revision: 1,
        ...overrides,
    } as Channel
}

function connection(channelId: string, state: PublisherConnection['state']): PublisherConnection {
    return { channelId, state } as PublisherConnection
}

const channelBlock = {
    kind: 'channel-list' as const,
    projectId: 'project-a',
    channelIds: ['channel-b', 'channel-a'],
    more: false,
}

describe('channelBlockRows', () => {
    it('keeps the stored order and names each connection state in words', () => {
        const rows = channelBlockRows(
            [channel('channel-a'), channel('channel-b')],
            [connection('channel-a', 'reconnect_required'), connection('channel-b', 'active')],
            channelBlock
        )
        expect(rows?.map(row => [row.id, row.stateKey])).toEqual([
            ['channel-b', 'channel_connected'],
            ['channel-a', 'publisher_reconnect_required_status'],
        ])
    })

    it('says archived or manual before any connection state', () => {
        const rows = channelBlockRows(
            [
                channel('channel-a', { state: 'archived' }),
                channel('channel-b', { executionMode: 'manual' }),
            ],
            [connection('channel-a', 'active'), connection('channel-b', 'active')],
            channelBlock
        )
        expect(rows?.map(row => row.stateKey)).toEqual(['channel_manual', 'channel_archived'])
    })

    it('describes a channel with no publisher instead of inventing a state', () => {
        const rows = channelBlockRows(
            [channel('channel-a'), channel('channel-b')],
            [],
            channelBlock
        )
        expect(rows?.map(row => row.stateKey)).toEqual([
            'channel_needs_connection',
            'channel_needs_connection',
        ])
    })

    it('returns null when a stored channel is gone, so the block shows one unavailable line', () => {
        expect(channelBlockRows([channel('channel-a')], [], channelBlock)).toBeNull()
    })
})

describe('analyticsBlockCounters', () => {
    it('always shows published and hides the rest when they did not happen', () => {
        expect(
            analyticsBlockCounters({ published: 12, failed: 0, ambiguous: 0, retries: 0 }).map(
                counter => counter.key
            )
        ).toEqual(['published'])
    })

    it('adds every other counter that happened, in the Performance page order', () => {
        expect(
            analyticsBlockCounters({ published: 12, failed: 2, ambiguous: 1, retries: 3 }).map(
                counter => [counter.key, counter.labelKey, counter.value]
            )
        ).toEqual([
            ['published', 'delivery_published', 12],
            ['failed', 'delivery_failed', 2],
            ['ambiguous', 'delivery_ambiguous', 1],
            ['retries', 'delivery_retries', 3],
        ])
    })
})

describe('notificationBlockRows', () => {
    const notification = (overrides: Partial<Notification>): Notification =>
        ({
            id: 'notification-1',
            projectId: 'project-a',
            title: 'Publication failed',
            body: 'The channel refused the post.',
            createdAt: 1_700_000_000_000,
            ...overrides,
        }) as Notification

    it('leads with the post title a notice carries, like Studio', () => {
        const rows = notificationBlockRows([
            notification({
                context: { postTitle: '  Harbour at dawn  ' } as Notification['context'],
            }),
        ])
        expect(rows).toEqual([
            { id: 'notification-1', title: 'Harbour at dawn', createdAt: 1_700_000_000_000 },
        ])
    })

    it('falls back to the stored title when the notice names no post', () => {
        const rows = notificationBlockRows([notification({ context: null })])
        expect(rows[0]?.title).toBe('Publication failed')
    })
})
