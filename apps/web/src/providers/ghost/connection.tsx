import { api } from '@/lib/api'
import { GhostConnectionDialog } from '@/providers/ghost/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <GhostConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, siteUrl, adminApiKey) => {
                await api.connectGhostPublisher(
                    props.channel.projectId,
                    channelId,
                    siteUrl,
                    adminApiKey
                )
                return props.onConnected()
            }}
        />
    )
}
