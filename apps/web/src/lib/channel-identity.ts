import { alphabeticVariant } from '@postdot/core'

import type { Channel } from '@/lib/api'
import { channelIcons } from '@/providers/identity-logos'

export { alphabeticVariant, channelNameExists, suggestChannelName } from '@postdot/core'

export type ChannelIdentityPeer = Pick<
    Channel,
    'id' | 'name' | 'profileId' | 'createdAt' | 'imageUrl'
>

export function channelVariant(channelId: string, channels: readonly ChannelIdentityPeer[]) {
    const channel = channels.find(item => item.id === channelId)
    if (!channel || !Object.hasOwn(channelIcons, channel.profileId)) return undefined
    const peers = channels
        .filter(item => item.profileId === channel.profileId)
        .toSorted(
            (left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id)
        )
    if (peers.length < 2) return undefined
    return alphabeticVariant(peers.findIndex(item => item.id === channelId))
}
