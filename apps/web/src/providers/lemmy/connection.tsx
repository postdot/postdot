import { api } from '@/lib/api'
import { LemmyConnectionDialog } from '@/providers/lemmy/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <LemmyConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, input) => {
                await api.connectLemmyPublisher(props.channel.projectId, channelId, input)
                return props.onConnected()
            }}
        />
    )
}
