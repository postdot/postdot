import { api } from '@/lib/api'
import { NostrConnectionDialog } from '@/providers/nostr/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <NostrConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, input) => {
                await api.connectNostrPublisher(props.channel.projectId, channelId, input)
                return props.onConnected()
            }}
        />
    )
}
