import { api } from '@/lib/api'
import { HashnodeConnectionDialog } from '@/providers/hashnode/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <HashnodeConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, publicationHost, accessToken) => {
                await api.connectHashnodePublisher(
                    props.channel.projectId,
                    channelId,
                    publicationHost,
                    accessToken
                )
                return props.onConnected()
            }}
        />
    )
}
