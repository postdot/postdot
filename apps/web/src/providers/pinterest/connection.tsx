import { api } from '@/lib/api'
import { PinterestConnectionDialog } from '@/providers/pinterest/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <PinterestConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, input) => {
                await api.connectPinterestPublisher(props.channel.projectId, channelId, input)
                return props.onConnected()
            }}
        />
    )
}
