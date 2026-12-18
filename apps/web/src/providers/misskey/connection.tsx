import { api } from '@/lib/api'
import { MisskeyConnectionDialog } from '@/providers/misskey/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <MisskeyConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, siteUrl, accessToken) => {
                await api.connectMisskeyPublisher(
                    props.channel.projectId,
                    channelId,
                    siteUrl,
                    accessToken
                )
                return props.onConnected()
            }}
        />
    )
}
