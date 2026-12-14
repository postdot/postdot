import { api } from '@/lib/api'
import { PixelfedConnectionDialog } from '@/providers/pixelfed/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <PixelfedConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, instanceUrl, accessToken) => {
                await api.connectPixelfedPublisher(
                    props.channel.projectId,
                    channelId,
                    instanceUrl,
                    accessToken
                )
                return props.onConnected()
            }}
        />
    )
}
