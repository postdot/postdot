import { api } from '@/lib/api'
import { ThreadsConnectionDialog } from '@/providers/threads/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <ThreadsConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, input) => {
                await api.connectThreadsPublisher(props.channel.projectId, channelId, input)
                return props.onConnected()
            }}
        />
    )
}
