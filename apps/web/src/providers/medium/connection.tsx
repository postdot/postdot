import { api } from '@/lib/api'
import { MediumConnectionDialog } from '@/providers/medium/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <MediumConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, input) => {
                await api.connectMediumPublisher(props.channel.projectId, channelId, input)
                return props.onConnected()
            }}
        />
    )
}
