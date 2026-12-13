import { api } from '@/lib/api'
import { SlackConnectionDialog } from '@/providers/slack/connection-dialog'

import type { ProviderConnectionProps } from '../contract'

export default function Connection(props: ProviderConnectionProps) {
    return (
        <SlackConnectionDialog
            channel={props.channel}
            disabled={props.disabled}
            reconnect={props.reconnect}
            onConnect={async (channelId, input) => {
                await api.connectSlackPublisher(props.channel.projectId, channelId, input)
                return props.onConnected()
            }}
        />
    )
}
