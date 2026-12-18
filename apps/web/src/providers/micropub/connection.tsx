import { api } from '@/lib/api'
import { MicropubConnectionDialog } from '@/providers/micropub/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <MicropubConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, input) => {
                await api.connectMicropubPublisher(props.channel.projectId, channelId, input)
                return props.onConnected()
            }}
        />
    )
}
