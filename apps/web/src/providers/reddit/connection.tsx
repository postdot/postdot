import { api } from '@/lib/api'
import { RedditConnectionDialog } from '@/providers/reddit/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <RedditConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, input) => {
                await api.connectRedditPublisher(props.channel.projectId, channelId, input)
                return props.onConnected()
            }}
        />
    )
}
