import type { Channel } from '@postdot/client'

export type Delivery = 'manual' | 'automatic'

/** The channels the server sends to by itself. The rest are published by a person at the time. */
export function automaticChannels(
    channels: readonly Pick<Channel, 'id' | 'defaultDeliveryMode'>[]
): ReadonlySet<string> {
    return new Set(
        channels
            .filter(({ defaultDeliveryMode }) => defaultDeliveryMode === 'automatic')
            .map(({ id }) => id)
    )
}
