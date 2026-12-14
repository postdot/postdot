import { api } from '@/lib/api'
import { TikTokConnectionDialog } from '@/providers/tiktok/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <TikTokConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, input) => {
                await api.connectTikTokPublisher(props.channel.projectId, channelId, input)
                return props.onConnected()
            }}
        />
    )
}
