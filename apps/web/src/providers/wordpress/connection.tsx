import { api } from '@/lib/api'
import { WordPressConnectionDialog } from '@/providers/wordpress/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <WordPressConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, siteUrl, username, applicationPassword) => {
                await api.connectWordPressPublisher(
                    props.channel.projectId,
                    channelId,
                    siteUrl,
                    username,
                    applicationPassword
                )
                return props.onConnected()
            }}
        />
    )
}
