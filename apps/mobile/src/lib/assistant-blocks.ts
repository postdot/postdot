import type { Channel, Notification, PublisherConnection } from '@postdot/client'
import { readAssistantBlock, type AssistantBlock } from '@postdot/core'

import type { MessageKey } from './i18n'
import type { DeliveryCounters } from './performance'

export type { AssistantBlock }

/**
 * The rich blocks carried on one shared assistant answer, validated with the
 * shared schema from `@postdot/core`. Anything the phone does not know yet
 * (a kind added server-side first) is dropped here; the answer text beside
 * the blocks stays the fallback every client can read.
 */
export function parseAssistantBlocks(value: unknown): readonly AssistantBlock[] {
    if (!Array.isArray(value)) return []
    const blocks: AssistantBlock[] = []
    for (const item of value) {
        const block = readAssistantBlock(item)
        if (block !== undefined && blocks.length < 10) blocks.push(block)
    }
    return blocks
}

/** The queue order a publication-list block asks for, as Studio fetches it. */
export function publicationBlockSort(
    state: 'draft' | 'scheduled' | 'published' | undefined
): 'queue' | 'updated_desc' | 'scheduled_desc' {
    if (state === 'draft') return 'updated_desc'
    if (state === 'published') return 'scheduled_desc'
    return 'queue'
}

/** A provider metric key in words: `likeCount` becomes `Like count`. */
export function metricLabel(metricName: string): string {
    const words = metricName
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .trim()
        .split(/\s+/)
        .filter(word => word.length > 0)
    if (words.length === 0) return metricName
    const [first, ...rest] = words
    return [
        first!.charAt(0).toUpperCase() + first!.slice(1),
        ...rest.map(word => word.charAt(0).toLowerCase() + word.slice(1)),
    ].join(' ')
}

/** One channel row on a channel-list block, shaped the way Studio reads it. */
export interface ChannelBlockRow {
    readonly id: string
    readonly name: string
    readonly profileId: string
    readonly imageUrl: string | null
    readonly stateKey: MessageKey
}

/**
 * Muted state text for a channel row, in Studio's order: an archived or manual
 * channel says that before any connection, and a channel without a publisher
 * says it is not connected rather than claiming a state nobody recorded.
 */
function channelStateKey(
    channel: Channel,
    connection: PublisherConnection | undefined
): MessageKey {
    if (channel.state === 'archived') return 'channel_archived'
    if (channel.executionMode === 'manual') return 'channel_manual'
    if (connection?.state === 'active') return 'channel_connected'
    if (connection?.state === 'revoked') return 'publisher_access_revoked'
    if (connection?.state === 'reconnect_required') return 'publisher_reconnect_required_status'
    return 'channel_needs_connection'
}

/**
 * The stored selection read against the live channel list: the rows in the
 * stored order, or null when a stored channel is gone, so the block shows its
 * unavailable line instead of an incomplete list.
 */
export function channelBlockRows(
    channels: readonly Channel[],
    connections: readonly PublisherConnection[],
    block: Extract<AssistantBlock, { kind: 'channel-list' }>
): readonly ChannelBlockRow[] | null {
    const channelsById = new Map(channels.map(channel => [channel.id, channel]))
    const connectionsByChannel = new Map(
        connections.map(connection => [connection.channelId, connection])
    )
    const rows: ChannelBlockRow[] = []
    for (const channelId of block.channelIds) {
        const channel = channelsById.get(channelId)
        if (channel === undefined) return null
        rows.push({
            id: channel.id,
            name: channel.name,
            profileId: channel.profileId,
            imageUrl: channel.imageUrl ?? null,
            stateKey: channelStateKey(channel, connectionsByChannel.get(channel.id)),
        })
    }
    return rows
}

/** One key number on an analytics-overview block. */
export interface AnalyticsBlockCounter {
    readonly key: 'published' | 'failed' | 'ambiguous' | 'retries'
    readonly labelKey: MessageKey
    readonly value: number
}

/**
 * Studio's rule for the delivery counters: published always, every other
 * number only when it happened, so a quiet week stays quiet.
 */
export function analyticsBlockCounters(
    counters: DeliveryCounters
): readonly AnalyticsBlockCounter[] {
    const ordered: readonly AnalyticsBlockCounter[] = [
        { key: 'published', labelKey: 'delivery_published', value: counters.published },
        { key: 'failed', labelKey: 'delivery_failed', value: counters.failed },
        { key: 'ambiguous', labelKey: 'delivery_ambiguous', value: counters.ambiguous },
        { key: 'retries', labelKey: 'delivery_retries', value: counters.retries },
    ]
    return ordered.filter(counter => counter.key === 'published' || counter.value > 0)
}

/** One row on a notification-inbox block. */
export interface NotificationBlockRow {
    readonly id: string
    readonly title: string
    readonly createdAt: number
}

/**
 * The latest notifications as the phone lists them: a notice that carries a
 * post title leads with it, like Studio, and the stored title stays as the
 * fallback for notices that name nothing else.
 */
export function notificationBlockRows(
    notifications: readonly Notification[]
): readonly NotificationBlockRow[] {
    return notifications.map(notification => ({
        id: notification.id,
        title: notification.context?.postTitle?.trim() || notification.title,
        createdAt: notification.createdAt,
    }))
}
