import type { Channel, PublisherConnection } from '@postdot/client'

export type Delivery = 'manual' | 'automatic'

/**
 * The channels Postdot can publish on by itself: not kept by hand, and with a
 * connection that works. The rest are published by a person at the time.
 */
export function automaticChannels(
    channels: readonly Pick<Channel, 'id' | 'executionMode'>[],
    connections: readonly Pick<PublisherConnection, 'channelId' | 'state'>[]
): ReadonlySet<string> {
    const connected = new Set(
        connections.filter(({ state }) => state === 'active').map(({ channelId }) => channelId)
    )
    return new Set(
        channels
            .filter(({ id, executionMode }) => executionMode !== 'manual' && connected.has(id))
            .map(({ id }) => id)
    )
}
